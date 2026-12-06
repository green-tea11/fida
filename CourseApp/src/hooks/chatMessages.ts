import type { Message, MessageStatus, ToolEvent } from '../api/types';

/** Чистые преобразования списка сообщений во время стриминга (без React — их легко тестировать). */

export const INTERRUPTED_MESSAGE = 'Ответ оборвался: связь с сервером прервалась. Попробуйте ещё раз.';

export interface NewAssistant {
  id: string;
  chatId: string;
  /** Повтор ответа: прежний ответ ассистента в конце списка заменяется новым. */
  replaceLast: boolean;
  now: string;
}

export function appendAssistant(messages: readonly Message[], { id, chatId, replaceLast, now }: NewAssistant): Message[] {
  const last = messages[messages.length - 1];
  const base = replaceLast && last?.role === 'assistant' ? messages.slice(0, -1) : messages;
  return [
    ...base,
    { id, chatId, role: 'assistant', content: '', attachments: [], sources: [], tools: [], status: 'streaming', createdAt: now },
  ];
}

/** Сервер сохранил сообщение пользователя: меняем черновую копию на настоящую. */
export function confirmUser(messages: readonly Message[], localId: string | null, saved: Message): Message[] {
  return localId ? messages.map((m) => (m.id === localId ? saved : m)) : [...messages, saved];
}

export function upsertMessage(messages: readonly Message[], next: Message): Message[] {
  return messages.some((m) => m.id === next.id)
    ? messages.map((m) => (m.id === next.id ? next : m))
    : [...messages, next];
}

export function dropMessage(messages: readonly Message[], id: string): Message[] {
  return messages.filter((m) => m.id !== id);
}

/** Закрыть сообщение, которое ещё «печатается»: остановлено пользователем или оборвалось. */
export function finishStreaming(messages: Message[], id: string | null, status: MessageStatus): Message[] {
  if (!id || !messages.some((m) => m.id === id && m.status === 'streaming')) return messages;
  return messages.map((m) => (m.id === id ? { ...m, status } : m));
}

export function upsertTool(tools: readonly ToolEvent[], next: ToolEvent): ToolEvent[] {
  return tools.some((item) => item.id === next.id)
    ? tools.map((item) => (item.id === next.id ? next : item))
    : [...tools, next];
}

export interface StreamEnd {
  /** Сервер прислал done или error. */
  finished: boolean;
  /** Текст события error от сервера. */
  error: string | null;
  aborted: boolean;
  /** Сообщение исключения (сеть, HTTP-ошибка). */
  thrown: string | null;
}

/** Чем закончился поток: статус «печатающегося» сообщения и текст ошибки для пользователя. */
export function streamOutcome({ finished, error, aborted, thrown }: StreamEnd): { status: MessageStatus | null; error: string | null } {
  if (aborted) return { status: 'stopped', error: null };
  if (thrown) return { status: 'error', error: thrown };
  if (error) return { status: 'error', error };
  if (!finished) return { status: 'error', error: INTERRUPTED_MESSAGE };
  return { status: null, error: null };
}

/** За сколько миллисекунд показать всё, что накопилось: пришёл большой кусок — текст ускоряется. */
const DRAIN_MS = 350;
/** Самая медленная скорость, символов в миллисекунду (~45 в секунду): медленная модель течёт ровно. */
const MIN_RATE = 0.045;

/**
 * Сколько ещё символов показать за прошедшее время. Ответ проявляется плавно, по буквам,
 * а не кусками: скорость растёт вместе с очередью и догоняет её примерно за треть секунды.
 */
export function revealCount(pending: number, elapsedMs: number): number {
  if (pending <= 0 || elapsedMs <= 0) return 0;
  const rate = Math.max(MIN_RATE, pending / DRAIN_MS);
  return Math.min(pending, Math.max(1, Math.round(rate * elapsedMs)));
}
