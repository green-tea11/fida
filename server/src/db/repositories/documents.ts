import type { Db, Param } from '../database';
import { invalidateUserVectors } from '../../rag/vector-cache';
import { newId, toIso, type Clock } from '../../util/common';

export interface DocumentRow {
  id: string;
  user_id: string;
  project_id: string | null;
  file_id: string | null;
  name: string;
  mime: string;
  size: number;
  status: 'processing' | 'ready' | 'error';
  error: string | null;
  chunk_count: number;
  char_count: number;
  embedding_model: string | null;
  preview: string;
  created_at: string;
}

/**
 * Which documents a request may see.
 * `all` — every document of the user; `project` — the project's documents plus the shared ones;
 * `shared` — only documents outside projects.
 */
export type DocumentScope = { kind: 'all' } | { kind: 'project'; projectId: string } | { kind: 'shared' };

export function scopeClause(scope: DocumentScope, column: string): { sql: string; params: Param[] } {
  switch (scope.kind) {
    case 'project':
      return { sql: `(${column} = ? OR ${column} IS NULL)`, params: [scope.projectId] };
    case 'shared':
      return { sql: `${column} IS NULL`, params: [] };
    default:
      return { sql: '1 = 1', params: [] };
  }
}

export class DocumentsRepo {
  constructor(private readonly db: Db, private readonly clock: Clock) {}

  list(userId: string, filter: { projectId?: string }): DocumentRow[] {
    if (filter.projectId === 'none') {
      return this.db.all<DocumentRow>(
        'SELECT * FROM documents WHERE user_id = ? AND project_id IS NULL ORDER BY created_at DESC', userId,
      );
    }
    if (filter.projectId) {
      return this.db.all<DocumentRow>(
        'SELECT * FROM documents WHERE user_id = ? AND project_id = ? ORDER BY created_at DESC', userId, filter.projectId,
      );
    }
    return this.db.all<DocumentRow>('SELECT * FROM documents WHERE user_id = ? ORDER BY created_at DESC', userId);
  }

  namesInScope(userId: string, scope: DocumentScope, limit: number): string[] {
    const clause = scopeClause(scope, 'project_id');
    return this.db
      .all<{ name: string }>(
        `SELECT name FROM documents WHERE user_id = ? AND status = 'ready' AND ${clause.sql} ORDER BY created_at DESC LIMIT ?`,
        userId, ...clause.params, limit,
      )
      .map((row) => row.name);
  }

  get(userId: string, id: string): DocumentRow | undefined {
    return this.db.get<DocumentRow>('SELECT * FROM documents WHERE id = ? AND user_id = ?', id, userId);
  }

  insert(input: { userId: string; projectId: string | null; fileId: string; name: string; mime: string; size: number }): DocumentRow {
    const id = newId();
    this.db.run(
      `INSERT INTO documents (id, user_id, project_id, file_id, name, mime, size, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'processing', ?)`,
      id, input.userId, input.projectId, input.fileId, input.name, input.mime, input.size, toIso(this.clock()),
    );
    return this.get(input.userId, id) as DocumentRow;
  }

  markReady(id: string, stats: { chunkCount: number; charCount: number; embeddingModel: string | null; preview: string }): void {
    this.db.run(
      `UPDATE documents SET status = 'ready', error = NULL, chunk_count = ?, char_count = ?, embedding_model = ?, preview = ?
       WHERE id = ?`,
      stats.chunkCount, stats.charCount, stats.embeddingModel, stats.preview, id,
    );
    this.dropVectorCache(id);
  }

  /** Documents become searchable (or not) on status changes, so the user's cached vectors are stale. */
  private dropVectorCache(id: string): void {
    const owner = this.db.get<{ user_id: string }>('SELECT user_id FROM documents WHERE id = ?', id);
    if (owner) invalidateUserVectors(owner.user_id);
  }

  markError(id: string, message: string): void {
    this.db.run("UPDATE documents SET status = 'error', error = ? WHERE id = ?", message, id);
    this.dropVectorCache(id);
  }

  /** Documents left in `processing` by a crash or restart are failed so the UI does not spin forever. */
  failStale(): number {
    return this.db.run(
      "UPDATE documents SET status = 'error', error = 'Обработка прервана перезапуском сервера' WHERE status = 'processing'",
    ).changes;
  }

  delete(userId: string, id: string): DocumentRow | undefined {
    const row = this.get(userId, id);
    if (row) {
      this.db.run('DELETE FROM documents WHERE id = ?', id);
      invalidateUserVectors(userId);
    }
    return row;
  }

  stats(userId: string): { documents: number; chunks: number } {
    const documents = this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM documents WHERE user_id = ?', userId)?.n ?? 0;
    const chunks = this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM chunks WHERE user_id = ?', userId)?.n ?? 0;
    return { documents, chunks };
  }
}
