import { Platform } from 'react-native';
import { fetch as expoFetch } from 'expo/fetch';
import { ApiError, authHeaders, getServerUrl, reportStatus } from './client';
import type { StreamEvent } from './types';
import { drainSse, parseSse, toStreamEvent } from './sseParser';
import { readWithIdleTimeout, StallError } from './timeouts';

export { parseSse, toStreamEvent } from './sseParser';

/** Сервер шлёт пинг каждые 15 с, но длинные вызовы инструментов могут молчать дольше: лимит тишины щедрый. */
export const STREAM_IDLE_MS = 90_000;

interface StreamOptions {
  path: string;
  body?: unknown;
  signal: AbortSignal;
  onEvent: (event: StreamEvent) => void;
}

/**
 * POST-запрос с потоковым ответом. В React Native стандартный fetch не умеет читать поток,
 * поэтому на телефоне используется expo/fetch, в браузере — встроенный fetch.
 */
export async function streamRequest({ path, body, signal, onEvent }: StreamOptions): Promise<void> {
  const doFetch = (Platform.OS === 'web' ? globalThis.fetch : expoFetch) as typeof globalThis.fetch;
  let response: Response;
  try {
    response = await doFetch(`${getServerUrl()}${path}`, {
      method: 'POST',
      headers: { ...authHeaders(), 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify(body ?? {}),
      signal,
    });
  } catch (error) {
    if (signal.aborted) return;
    throw new ApiError(0, 'network', error instanceof Error ? error.message : 'Сервер недоступен');
  }
  reportStatus(response.status);
  if (!response.ok || !response.body) {
    let message = `Ошибка ${response.status}`;
    try {
      const json = (await response.json()) as { error?: { message?: string } };
      message = json.error?.message ?? message;
    } catch {
      // тело не JSON — оставляем код ответа
    }
    throw new ApiError(response.status, 'stream', message);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await readWithIdleTimeout(reader, STREAM_IDLE_MS);
      if (done) {
        for (const raw of drainSse(buffer + decoder.decode())) {
          const event = toStreamEvent(raw);
          if (event) onEvent(event);
        }
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      const { events, rest } = parseSse(buffer);
      buffer = rest;
      for (const raw of events) {
        const event = toStreamEvent(raw);
        if (event) onEvent(event);
      }
    }
  } catch (error) {
    // Обрыв по тишине: закрываем соединение, иначе оно висит до таймаута ОС
    if (error instanceof StallError) void reader.cancel().catch(() => undefined);
    if (!signal.aborted) throw error;
  } finally {
    reader.releaseLock?.();
  }
}
