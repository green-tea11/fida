/** Разбор потока Server-Sent Events. Без зависимостей от React Native — тестируется в Node. */
import type { StreamEvent, ToolEvent } from './types';

export interface RawSseEvent {
  event: string;
  data: string;
}

/** Разбирает накопленный буфер SSE на события; незаконченный хвост возвращает отдельно. */
export function parseSse(buffer: string): { events: RawSseEvent[]; rest: string } {
  const normalized = buffer.replace(/\r\n/g, '\n');
  const blocks = normalized.split('\n\n');
  const rest = blocks.pop() ?? '';
  const events: RawSseEvent[] = [];
  for (const block of blocks) {
    let event = 'message';
    const data: string[] = [];
    for (const line of block.split('\n')) {
      if (!line || line.startsWith(':')) continue; // комментарий-пинг
      const colon = line.indexOf(':');
      const field = colon === -1 ? line : line.slice(0, colon);
      const value = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '');
      if (field === 'event') event = value;
      if (field === 'data') data.push(value);
    }
    if (data.length) events.push({ event, data: data.join('\n') });
  }
  return { events, rest };
}

/** Хвост буфера после закрытия потока: последнее событие могло прийти без завершающей пустой строки. */
export function drainSse(rest: string): RawSseEvent[] {
  return rest.trim() ? parseSse(`${rest}\n\n`).events : [];
}

export function toStreamEvent(raw: RawSseEvent): StreamEvent | null {
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(raw.data) as Record<string, unknown>;
  } catch {
    return null;
  }
  switch (raw.event) {
    case 'tool':
      return { type: 'tool', tool: payload as unknown as ToolEvent };
    case 'user':
    case 'start':
    case 'delta':
    case 'sources':
    case 'attachment':
    case 'title':
    case 'done':
    case 'error':
      return { type: raw.event, ...payload } as StreamEvent;
    default:
      return null;
  }
}
