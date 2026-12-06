import type { Db } from '../database';
import { scopeClause, type DocumentScope } from './documents';
import { normalize, vectorToBlob } from '../../rag/vector';
import { invalidateUserVectors, VectorCache } from '../../rag/vector-cache';

export interface NewChunk {
  idx: number;
  text: string;
  embedding: Float32Array | null;
}

export interface ChunkHit {
  id: number;
  documentId: string;
  documentName: string;
  idx: number;
  text: string;
}

export interface ChunkVector {
  id: number;
  vector: Float32Array;
}

export interface PendingChunk {
  id: number;
  userId: string;
  text: string;
}

export class ChunksRepo {
  private readonly cache = new VectorCache();

  constructor(private readonly db: Db) {}

  insertMany(input: {
    documentId: string;
    userId: string;
    projectId: string | null;
    embeddingModel: string | null;
    chunks: readonly NewChunk[];
  }): void {
    const statement = this.db.raw.prepare(
      `INSERT INTO chunks (document_id, user_id, project_id, idx, text, embedding, embedding_model)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    this.db.transaction(() => {
      input.chunks.forEach((chunk) => {
        statement.run(
          input.documentId,
          input.userId,
          input.projectId,
          chunk.idx,
          chunk.text,
          chunk.embedding ? vectorToBlob(normalize(chunk.embedding)) : null,
          chunk.embedding ? input.embeddingModel : null,
        );
      });
    });
    invalidateUserVectors(input.userId);
  }

  /** Chunks of ready documents that have no vector or one from another model, oldest first. */
  pendingEmbeddings(model: string, afterId: number, limit: number): PendingChunk[] {
    return this.db
      .all<{ id: number; user_id: string; text: string }>(
        `SELECT c.id, c.user_id, c.text FROM chunks c JOIN documents d ON d.id = c.document_id
         WHERE c.id > ? AND d.status = 'ready' AND (c.embedding IS NULL OR c.embedding_model IS NOT ?)
         ORDER BY c.id LIMIT ?`,
        afterId, model, limit,
      )
      .map((row) => ({ id: row.id, userId: row.user_id, text: row.text }));
  }

  /** Stores (normalised) vectors for existing chunks and records the model on fully embedded documents. */
  setEmbeddings(model: string, items: readonly { id: number; userId: string; embedding: Float32Array }[]): void {
    const update = this.db.raw.prepare('UPDATE chunks SET embedding = ?, embedding_model = ? WHERE id = ?');
    const refresh = this.db.raw.prepare(
      `UPDATE documents SET embedding_model = ?
       WHERE id = (SELECT document_id FROM chunks WHERE id = ?)
         AND NOT EXISTS (SELECT 1 FROM chunks c WHERE c.document_id = documents.id AND (c.embedding IS NULL OR c.embedding_model IS NOT ?))`,
    );
    this.db.transaction(() => {
      items.forEach((item) => {
        update.run(vectorToBlob(normalize(item.embedding)), model, item.id);
        refresh.run(model, item.id, model);
      });
    });
    new Set(items.map((item) => item.userId)).forEach(invalidateUserVectors);
  }

  /** BM25 keyword search; results are ordered best first. */
  keywordSearch(userId: string, scope: DocumentScope, ftsQuery: string, limit: number): ChunkHit[] {
    const clause = scopeClause(scope, 'c.project_id');
    return this.db
      .all<{ id: number; document_id: string; name: string; idx: number; text: string }>(
        `SELECT c.id, c.document_id, d.name, c.idx, c.text
         FROM chunks_fts f
         JOIN chunks c ON c.id = f.rowid
         JOIN documents d ON d.id = c.document_id
         WHERE chunks_fts MATCH ? AND c.user_id = ? AND d.status = 'ready' AND ${clause.sql}
         ORDER BY bm25(chunks_fts) LIMIT ?`,
        ftsQuery, userId, ...clause.params, limit,
      )
      .map((row) => ({ id: row.id, documentId: row.document_id, documentName: row.name, idx: row.idx, text: row.text }));
  }

  /**
   * All unit-length vectors in scope produced by `model` (vectors from other models are not comparable).
   * Served from a per-user cache that is dropped whenever the user's chunks or documents change.
   */
  vectors(userId: string, scope: DocumentScope, model: string): ChunkVector[] {
    const all = this.cache.get(userId, model, () =>
      this.db.all<{ id: number; project_id: string | null; embedding: Uint8Array }>(
        `SELECT c.id, c.project_id, c.embedding FROM chunks c JOIN documents d ON d.id = c.document_id
         WHERE c.user_id = ? AND c.embedding IS NOT NULL AND c.embedding_model = ? AND d.status = 'ready'`,
        userId, model,
      ),
    );
    if (scope.kind === 'all') return all;
    return all.filter((item) => item.projectId === null || (scope.kind === 'project' && item.projectId === scope.projectId));
  }

  byIds(ids: readonly number[]): ChunkHit[] {
    if (ids.length === 0) return [];
    const placeholders = ids.map(() => '?').join(', ');
    const rows = this.db.all<{ id: number; document_id: string; name: string; idx: number; text: string }>(
      `SELECT c.id, c.document_id, d.name, c.idx, c.text FROM chunks c JOIN documents d ON d.id = c.document_id
       WHERE c.id IN (${placeholders})`,
      ...ids,
    );
    const byId = new Map(rows.map((row) => [row.id, row]));
    return ids.flatMap((id) => {
      const row = byId.get(id);
      return row ? [{ id: row.id, documentId: row.document_id, documentName: row.name, idx: row.idx, text: row.text }] : [];
    });
  }
}
