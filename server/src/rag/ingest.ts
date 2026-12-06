import type { Logger } from 'pino';
import type { Repos } from '../db/repositories';
import type { DocumentRow } from '../db/repositories/documents';
import type { Embedder } from '../llm/types';
import { truncate } from '../util/common';
import { chunkText } from './chunk';
import { extractDocumentText } from './extract';
import { ExtractionError, userFacingDocumentError } from './extraction-error';

export const MAX_CHUNKS = 2000;
const REINDEX_BATCH = 32;
export const REINDEX_INTERVAL_MS = 10 * 60 * 1000;

/**
 * Indexes uploaded documents one at a time in the background (a single queue for the whole
 * server, so parsing and embedding never run in parallel):
 * extract text → chunk → embed → store chunks (FTS index is kept by triggers).
 */
export class Ingestor {
  private queue: Promise<void> = Promise.resolve();
  private reindexTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly repos: Repos,
    private readonly embedder: Embedder | null,
    private readonly logger: Logger,
  ) {
    if (!embedder) this.logger.warn('Эмбеддинги не настроены: база знаний будет искать только по словам');
  }

  enqueue(document: DocumentRow, data: Buffer): void {
    this.queue = this.queue.then(() => this.process(document, data));
  }

  /**
   * Embeds chunks that have no vector (embedding failed at ingest, or no embedder was configured then)
   * or whose vector came from another model. Runs in the ingest queue; does nothing without an embedder.
   * Returns how many chunks were embedded.
   */
  reindexMissing(): Promise<number> {
    const job = this.queue.then(() => this.reindexPass());
    this.queue = job.then(() => undefined, () => undefined);
    return job.catch((error: unknown) => {
      this.logger.warn({ err: error }, 'Переиндексация документов прервана');
      return 0;
    });
  }

  /** Runs `reindexMissing` now and then every `intervalMs` (the timer never keeps the process alive). */
  startReindexing(intervalMs = REINDEX_INTERVAL_MS): void {
    if (!this.embedder || this.reindexTimer) return;
    void this.reindexMissing();
    this.reindexTimer = setInterval(() => void this.reindexMissing(), intervalMs);
    this.reindexTimer.unref();
  }

  stopReindexing(): void {
    if (this.reindexTimer) clearInterval(this.reindexTimer);
    this.reindexTimer = null;
  }

  /** Resolves when every queued document has been processed (used by tests and shutdown). */
  whenIdle(): Promise<void> {
    return this.queue;
  }

  private async process(document: DocumentRow, data: Buffer): Promise<void> {
    try {
      const text = await extractDocumentText(data, document.name, document.mime);
      const pieces = chunkText(text);
      if (pieces.length > MAX_CHUNKS) {
        throw new ExtractionError(`Документ слишком большой: больше ${MAX_CHUNKS} фрагментов — разделите его на части`);
      }
      const vectors = await this.embedAll(pieces);
      if (!this.repos.documents.get(document.user_id, document.id)) return; // deleted meanwhile
      this.repos.chunks.insertMany({
        documentId: document.id,
        userId: document.user_id,
        projectId: document.project_id,
        embeddingModel: vectors ? this.embedder?.model ?? null : null,
        chunks: pieces.map((piece, idx) => ({ idx, text: piece, embedding: vectors?.[idx] ?? null })),
      });
      this.repos.documents.markReady(document.id, {
        chunkCount: pieces.length,
        charCount: text.length,
        embeddingModel: vectors ? this.embedder?.model ?? null : null,
        preview: truncate(text, 2000),
      });
      this.logger.info({ documentId: document.id, chunks: pieces.length }, 'Документ проиндексирован');
    } catch (error) {
      this.logger.warn({ err: error, documentId: document.id }, 'Не удалось проиндексировать документ');
      this.repos.documents.markError(document.id, userFacingDocumentError(error));
    }
  }

  private async reindexPass(): Promise<number> {
    const embedder = this.embedder;
    if (!embedder) return 0;
    let cursor = 0;
    let done = 0;
    for (;;) {
      const batch = this.repos.chunks.pendingEmbeddings(embedder.model, cursor, REINDEX_BATCH);
      if (batch.length === 0) break;
      cursor = batch.at(-1)!.id;
      try {
        const vectors = await embedder.embed(batch.map((chunk) => chunk.text));
        if (!hasVectors(vectors, batch.length)) throw new Error(`Эмбеддер вернул ${vectors.length} векторов вместо ${batch.length}`);
        this.repos.chunks.setEmbeddings(embedder.model, batch.map((chunk, i) => ({ id: chunk.id, userId: chunk.userId, embedding: vectors[i]! })));
        done += batch.length;
      } catch (error) {
        this.logger.warn({ err: error, chunkId: cursor, embedded: done }, 'Не удалось доиндексировать фрагменты документов, повтор позже');
        break;
      }
    }
    if (done > 0) this.logger.info({ chunks: done }, 'Фрагменты документов доиндексированы для поиска по смыслу');
    return done;
  }

  private async embedAll(pieces: readonly string[]): Promise<Float32Array[] | null> {
    if (!this.embedder || pieces.length === 0) return null;
    try {
      const vectors = await this.embedder.embed(pieces);
      if (!hasVectors(vectors, pieces.length)) {
        throw new Error(`Эмбеддер вернул ${vectors.length} векторов вместо ${pieces.length}`);
      }
      return vectors;
    } catch (error) {
      this.logger.warn(
        { err: error, chunks: pieces.length, model: this.embedder.model },
        'Эмбеддинги не получены — документ доступен только для поиска по словам, фрагменты будут доиндексированы позже',
      );
      return null;
    }
  }
}

/** Exactly `count` non-empty vectors, all of one dimension. */
function hasVectors(vectors: readonly Float32Array[], count: number): boolean {
  if (vectors.length !== count) return false;
  const size = vectors[0]?.length ?? 0;
  return size > 0 && vectors.every((vector) => vector?.length === size);
}
