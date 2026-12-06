import { describe, expect, it } from 'vitest';
import { drainSse, parseSse, toStreamEvent } from './sseParser';

describe('parseSse', () => {
  it('splits complete events and keeps the unfinished tail', () => {
    const { events, rest } = parseSse('event: delta\ndata: {"text":"При"}\n\nevent: delta\ndata: {"te');
    expect(events).toEqual([{ event: 'delta', data: '{"text":"При"}' }]);
    expect(rest).toBe('event: delta\ndata: {"te');
  });

  it('skips keep-alive comments and handles CRLF', () => {
    const { events, rest } = parseSse(': ping\r\n\r\nevent: start\r\ndata: {"messageId":"m1"}\r\n\r\n');
    expect(events).toEqual([{ event: 'start', data: '{"messageId":"m1"}' }]);
    expect(rest).toBe('');
  });

  it('joins multi-line data and defaults the event name', () => {
    const { events } = parseSse('data: line one\ndata: line two\n\n');
    expect(events).toEqual([{ event: 'message', data: 'line one\nline two' }]);
  });

  it('reassembles an event split across network chunks', () => {
    let buffer = '';
    const seen: string[] = [];
    for (const chunk of ['event: del', 'ta\ndata: {"text":"a"}', '\n', '\n']) {
      buffer += chunk;
      const parsed = parseSse(buffer);
      buffer = parsed.rest;
      seen.push(...parsed.events.map((e) => e.data));
    }
    expect(seen).toEqual(['{"text":"a"}']);
  });
});

describe('toStreamEvent', () => {
  it('maps known events to typed stream events', () => {
    expect(toStreamEvent({ event: 'delta', data: '{"text":"Привет"}' })).toEqual({ type: 'delta', text: 'Привет' });
    expect(toStreamEvent({ event: 'tool', data: '{"id":"t1","name":"web_search","status":"running","label":"Ищу"}' })).toEqual({
      type: 'tool',
      tool: { id: 't1', name: 'web_search', status: 'running', label: 'Ищу' },
    });
    expect(toStreamEvent({ event: 'error', data: '{"message":"Модель недоступна"}' })).toEqual({
      type: 'error',
      message: 'Модель недоступна',
    });
  });

  it('ignores unknown events and broken JSON', () => {
    expect(toStreamEvent({ event: 'surprise', data: '{}' })).toBeNull();
    expect(toStreamEvent({ event: 'delta', data: '{not json' })).toBeNull();
  });
});

describe('drainSse', () => {
  it('parses a last event the server closed without a blank line', () => {
    expect(drainSse('event: done\ndata: {"ok":true}')).toEqual([{ event: 'done', data: '{"ok":true}' }]);
  });

  it('returns nothing for an empty or whitespace tail', () => {
    expect(drainSse('')).toEqual([]);
    expect(drainSse('\n')).toEqual([]);
  });
});
