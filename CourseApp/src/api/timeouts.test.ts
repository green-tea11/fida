import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readWithIdleTimeout, StallError, withTimeout } from './timeouts';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('readWithIdleTimeout', () => {
  it('возвращает данные, если они пришли вовремя', async () => {
    const reader = { read: () => Promise.resolve({ done: false, value: 1 }) };
    await expect(readWithIdleTimeout(reader, 1000)).resolves.toEqual({ done: false, value: 1 });
  });

  it('бросает StallError, если байтов нет дольше лимита', async () => {
    const reader = { read: () => new Promise<never>(() => undefined) };
    const result = readWithIdleTimeout(reader, 1000);
    const assertion = expect(result).rejects.toBeInstanceOf(StallError);
    await vi.advanceTimersByTimeAsync(1001);
    await assertion;
  });

  it('не срабатывает, если данные пришли до лимита, и не оставляет таймеров', async () => {
    let resolve!: (v: { done: boolean; value: number }) => void;
    const reader = { read: () => new Promise<{ done: boolean; value: number }>((r) => (resolve = r)) };
    const result = readWithIdleTimeout(reader, 1000);
    await vi.advanceTimersByTimeAsync(999);
    resolve({ done: false, value: 2 });
    await expect(result).resolves.toEqual({ done: false, value: 2 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('пробрасывает ошибку чтения и чистит таймер', async () => {
    const reader = { read: () => Promise.reject(new Error('boom')) };
    await expect(readWithIdleTimeout(reader, 1000)).rejects.toThrow('boom');
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('withTimeout', () => {
  it('прерывает сигнал по истечении времени и помечает это', async () => {
    const guard = withTimeout(undefined, 500);
    expect(guard.signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(501);
    expect(guard.signal.aborted).toBe(true);
    expect(guard.timedOut()).toBe(true);
  });

  it('повторяет отмену вызывающего и не считает её таймаутом', () => {
    const caller = new AbortController();
    const guard = withTimeout(caller.signal, 500);
    caller.abort();
    expect(guard.signal.aborted).toBe(true);
    expect(guard.timedOut()).toBe(false);
  });

  it('учитывает уже отменённый сигнал вызывающего', () => {
    const caller = new AbortController();
    caller.abort();
    expect(withTimeout(caller.signal, 500).signal.aborted).toBe(true);
  });

  it('dispose снимает таймер', () => {
    const guard = withTimeout(undefined, 500);
    guard.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
});
