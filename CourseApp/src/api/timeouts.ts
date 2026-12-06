/** Таймауты сети без зависимостей от React Native — тестируются в Node. */

/** Сервер молчит дольше допустимого. */
export class StallError extends Error {
  constructor(message = 'Сервер перестал отвечать. Попробуйте ещё раз.') {
    super(message);
    this.name = 'StallError';
  }
}

interface Readable<T> {
  read: () => Promise<T>;
}

/** Одно чтение из потока с лимитом тишины: нет байтов дольше idleMs — StallError. */
export function readWithIdleTimeout<T>(reader: Readable<T>, idleMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new StallError()), idleMs);
    reader.read().then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export interface TimeoutGuard {
  signal: AbortSignal;
  /** Сигнал сработал именно по таймеру, а не по отмене вызывающего. */
  timedOut: () => boolean;
  dispose: () => void;
}

/** Сигнал, который срабатывает по таймеру или по отмене переданного сигнала. */
export function withTimeout(caller: AbortSignal | undefined, ms: number): TimeoutGuard {
  const controller = new AbortController();
  let timedOut = false;
  const onCallerAbort = () => controller.abort();
  if (caller?.aborted) controller.abort();
  else caller?.addEventListener('abort', onCallerAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, ms);
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    dispose: () => {
      clearTimeout(timer);
      caller?.removeEventListener('abort', onCallerAbort);
    },
  };
}
