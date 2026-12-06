import type { Logger } from 'pino';
import type { Repos } from '../db/repositories';
import type { PendingMessage } from '../db/repositories/message-vectors';
import type { Embedder } from '../llm/types';
import { chunkText } from '../rag/chunk';

export interface IndexerOptions {
  /** Messages embedded per request to the embedding model. */
  batchSize?: number;
}

const DEFAULT_BATCH = 32;
/** After an embedding outage, everything missed is indexed again this much later, without waiting for a restart. */
const RETRY_AFTER_MS = 5 * 60_000;
/** A long reply (a report, a summary) becomes several vectors, but never more than this. */
const MAX_PARTS = 8;
const PART_SIZE = 1000;
const PART_OVERLAP = 150;

function partsOf(content: string): string[] {
  const parts = chunkText(content, { size: PART_SIZE, overlap: PART_OVERLAP });
  return (parts.length > 0 ? parts : [content]).slice(0, MAX_PARTS);
}

/**
 * Embeds chat messages in the background so past chats can be found by meaning: new messages
 * after each reply, and everything older once at startup. A single queue, like document
 * indexing, so it never competes with itself for the model. Without an embedder it does
 * nothing and chat search stays keyword-only.
 */
export class MessageIndexer {
  private queue: Promise<void> = Promise.resolve();
  private stopped = false;
  private readonly batchSize: number;
  /** Chats already waiting in the queue: during an outage each new reply must not add another job. */
  private readonly queuedChats = new Set<string>();
  private retryTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly repos: Repos,
    private readonly embedder: Embedder | null,
    private readonly logger: Logger,
    options: IndexerOptions = {},
  ) {
    this.batchSize = options.batchSize ?? DEFAULT_BATCH;
  }

  /** Indexes the messages of one chat that have no vectors yet (called after a reply). */
  indexChat(chatId: string): void {
    if (!this.embedder || this.queuedChats.has(chatId)) return;
    this.queuedChats.add(chatId);
    this.enqueue(() => {
      // released before draining: a reply that arrives meanwhile queues the chat again
      this.queuedChats.delete(chatId);
      return this.drain(chatId);
    });
  }

  /** Indexes every message that has no vectors yet (called once at startup). */
  backfill(): void {
    this.enqueue(async () => {
      const count = await this.drain(null);
      if (count > 0) this.logger.info({ messages: count }, 'Прошлые сообщения проиндексированы для поиска по смыслу');
    });
  }

  whenIdle(): Promise<void> {
    return this.queue;
  }

  /** Stops after the current batch (shutdown). */
  stop(): void {
    this.stopped = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  /** One delayed backfill after a failure; repeated failures do not stack timers. */
  private scheduleRetry(): void {
    if (this.stopped || this.retryTimer) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.backfill();
    }, RETRY_AFTER_MS);
    this.retryTimer.unref?.();
  }

  private enqueue(job: () => Promise<unknown>): void {
    if (!this.embedder) return;
    this.queue = this.queue.then(job).then(
      () => undefined,
      (error: unknown) => this.logger.warn({ err: error }, 'Индексация сообщений прервана'),
    );
  }

  /** Embeds pending messages batch by batch; the rowid cursor guarantees progress. Returns the count. */
  private async drain(chatId: string | null): Promise<number> {
    const embedder = this.embedder;
    if (!embedder) return 0;
    let cursor = 0;
    let done = 0;
    while (!this.stopped) {
      const batch = this.repos.messageVectors.pending(embedder.model, this.batchSize, cursor, chatId);
      if (batch.length === 0) break;
      cursor = batch.at(-1)!.rowid;
      if (!(await this.embedBatch(embedder, batch))) break;
      done += batch.length;
    }
    return done;
  }

  private async embedBatch(embedder: Embedder, batch: readonly PendingMessage[]): Promise<boolean> {
    const parts = batch.map((message) => partsOf(message.content));
    let vectors: Float32Array[];
    const texts = parts.flat();
    try {
      vectors = await embedder.embed(texts);
    } catch (error) {
      this.logger.warn({ err: error }, 'Эмбеддинги сообщений не получены — поиск по прошлым чатам пока только по словам');
      this.scheduleRetry();
      return false;
    }
    if (vectors.length !== texts.length) {
      // half a set of vectors would be stored as if complete: treat it as a failure instead
      this.logger.warn({ expected: texts.length, received: vectors.length }, 'Модель эмбеддингов вернула не все векторы');
      this.scheduleRetry();
      return false;
    }
    let offset = 0;
    let failed = 0;
    for (const [index, message] of batch.entries()) {
      const count = parts[index]!.length;
      try {
        this.repos.messageVectors.replace(message.id, message.userId, embedder.model, vectors.slice(offset, offset + count));
      } catch (error) {
        // например, сообщение удалено при «повторить ответ» между выборкой и записью: остальные это не касается
        failed += 1;
        this.logger.warn({ err: error, messageId: message.id }, 'Вектор сообщения не сохранён');
      }
      offset += count;
    }
    if (failed > 0) this.scheduleRetry();
    return true;
  }
}
