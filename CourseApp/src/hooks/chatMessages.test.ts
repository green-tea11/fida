import { describe, expect, it } from 'vitest';
import type { Message, ToolEvent } from '../api/types';
import {
  appendAssistant,
  confirmUser,
  dropMessage,
  finishStreaming,
  INTERRUPTED_MESSAGE,
  revealCount,
  streamOutcome,
  upsertMessage,
  upsertTool,
} from './chatMessages';

const message = (id: string, role: Message['role'], extra: Partial<Message> = {}): Message => ({
  id,
  chatId: 'c1',
  role,
  content: '',
  attachments: [],
  sources: [],
  tools: [],
  status: 'complete',
  createdAt: '2026-12-03T10:00:00.000Z',
  ...extra,
});

const tool = (id: string, status: ToolEvent['status']): ToolEvent =>
  ({ id, name: 'search_knowledge', status, label: 'Ищу' }) as ToolEvent;

describe('appendAssistant', () => {
  it('adds an empty streaming assistant message to the end', () => {
    const before = [message('u1', 'user')];
    const after = appendAssistant(before, { id: 'a1', chatId: 'c1', replaceLast: false, now: '2026-12-03T10:00:01.000Z' });
    expect(after).toHaveLength(2);
    expect(after[1]).toMatchObject({ id: 'a1', role: 'assistant', status: 'streaming', content: '' });
    expect(before).toHaveLength(1);
  });

  it('replaces the previous assistant answer when regenerating', () => {
    const before = [message('u1', 'user'), message('a0', 'assistant', { content: 'старый ответ' })];
    const after = appendAssistant(before, { id: 'a1', chatId: 'c1', replaceLast: true, now: 'x' });
    expect(after.map((m) => m.id)).toEqual(['u1', 'a1']);
  });

  it('keeps a trailing user message when regenerating after a failed reply', () => {
    const before = [message('u1', 'user')];
    const after = appendAssistant(before, { id: 'a1', chatId: 'c1', replaceLast: true, now: 'x' });
    expect(after.map((m) => m.id)).toEqual(['u1', 'a1']);
  });
});

describe('confirmUser', () => {
  it('swaps the optimistic message for the saved one', () => {
    const saved = message('u-server', 'user', { content: 'привет' });
    const after = confirmUser([message('local-1', 'user')], 'local-1', saved);
    expect(after).toEqual([saved]);
  });

  it('appends the saved message when there was no optimistic one', () => {
    const saved = message('u-server', 'user');
    expect(confirmUser([], null, saved)).toEqual([saved]);
  });
});

describe('upsertMessage', () => {
  it('replaces a message with the same id', () => {
    const final = message('a1', 'assistant', { content: 'готово' });
    const after = upsertMessage([message('a1', 'assistant', { status: 'streaming' })], final);
    expect(after).toEqual([final]);
  });

  it('appends a message that is not in the list yet', () => {
    const final = message('a1', 'assistant');
    expect(upsertMessage([message('u1', 'user')], final).map((m) => m.id)).toEqual(['u1', 'a1']);
  });
});

describe('finishStreaming', () => {
  it('marks a still-streaming message with the given status', () => {
    const after = finishStreaming([message('a1', 'assistant', { status: 'streaming' })], 'a1', 'stopped');
    expect(after[0]?.status).toBe('stopped');
  });

  it('leaves a message that already has a final status alone', () => {
    const before = [message('a1', 'assistant', { status: 'error' })];
    expect(finishStreaming(before, 'a1', 'stopped')).toBe(before);
  });

  it('does nothing without a target', () => {
    const before = [message('a1', 'assistant', { status: 'streaming' })];
    expect(finishStreaming(before, null, 'error')).toBe(before);
  });
});

describe('dropMessage', () => {
  it('removes the message by id', () => {
    expect(dropMessage([message('a', 'user'), message('b', 'user')], 'a').map((m) => m.id)).toEqual(['b']);
  });
});

describe('upsertTool', () => {
  it('updates a running tool in place and appends new ones', () => {
    const running = [tool('t1', 'running')];
    expect(upsertTool(running, tool('t1', 'done'))).toEqual([tool('t1', 'done')]);
    expect(upsertTool(running, tool('t2', 'running'))).toHaveLength(2);
  });
});

describe('streamOutcome', () => {
  it('is a success when the server sent done', () => {
    expect(streamOutcome({ finished: true, error: null, aborted: false, thrown: null })).toEqual({ status: null, error: null });
  });

  it('reports the server error event', () => {
    expect(streamOutcome({ finished: true, error: 'Модель недоступна', aborted: false, thrown: null })).toEqual({
      status: 'error',
      error: 'Модель недоступна',
    });
  });

  it('treats a stream that ended without done as interrupted', () => {
    expect(streamOutcome({ finished: false, error: null, aborted: false, thrown: null })).toEqual({
      status: 'error',
      error: INTERRUPTED_MESSAGE,
    });
  });

  it('reports a network failure', () => {
    expect(streamOutcome({ finished: false, error: null, aborted: false, thrown: 'Сервер недоступен' })).toEqual({
      status: 'error',
      error: 'Сервер недоступен',
    });
  });

  it('is a quiet stop when the user aborted', () => {
    expect(streamOutcome({ finished: false, error: null, aborted: true, thrown: null })).toEqual({ status: 'stopped', error: null });
  });
});

describe('revealCount', () => {
  it('catches up with a big chunk within about a third of a second', () => {
    // 350 символов ждут показа — за кадр в 35 мс показываем ~35, за 10 кадров догоняем
    expect(revealCount(350, 35)).toBe(35);
    expect(revealCount(1400, 35)).toBe(140);
  });

  it('keeps flowing at least a few characters per frame when little is left', () => {
    expect(revealCount(3, 33)).toBeGreaterThanOrEqual(1);
    expect(revealCount(3, 33)).toBeLessThanOrEqual(3);
  });

  it('never shows more than is waiting and shows everything after a long pause', () => {
    expect(revealCount(10, 5000)).toBe(10);
    expect(revealCount(0, 33)).toBe(0);
    expect(revealCount(10, 0)).toBe(0);
  });
});
