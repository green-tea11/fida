import type { Db, Param } from '../database';
import { blobToVector, vectorToBlob } from '../../rag/vector';

export interface PendingMessage {
  rowid: number;
  id: string;
  userId: string;
  content: string;
}

/** Which messages a chat search may look at. Dates are ISO instants; `before` is exclusive. */
export interface MessageFilter {
  excludeChatId: string | null;
  after: string | null;
  before: string | null;
}

export interface MessageVector {
  /** The message's rowid, the id the search rankings share. */
  id: number;
  vector: Float32Array;
}

/** SQL conditions on `messages m` for a filter, with their parameters. */
export function messageFilterSql(filter: MessageFilter): { sql: string; params: Param[] } {
  return {
    sql: '(? IS NULL OR m.chat_id <> ?) AND (? IS NULL OR m.created_at >= ?) AND (? IS NULL OR m.created_at < ?)',
    params: [filter.excludeChatId, filter.excludeChatId, filter.after, filter.after, filter.before, filter.before],
  };
}

/** Embeddings of chat messages, one row per part of a message. */
export class MessageVectorsRepo {
  constructor(private readonly db: Db) {}

  /** Non-empty messages without vectors from `model`, in rowid order after `afterRowid`. */
  pending(model: string, limit: number, afterRowid: number, chatId: string | null = null): PendingMessage[] {
    return this.db.all<PendingMessage>(
      `SELECT m.rowid AS rowid, m.id AS id, m.user_id AS userId, m.content AS content FROM messages m
       WHERE m.rowid > ? AND (? IS NULL OR m.chat_id = ?) AND length(trim(m.content)) > 0
         AND NOT EXISTS (SELECT 1 FROM message_vectors v WHERE v.message_id = m.id AND v.embedding_model = ?)
       ORDER BY m.rowid LIMIT ?`,
      afterRowid, chatId, chatId, model, limit,
    );
  }

  /** Replaces a message's vectors; a message deleted meanwhile is skipped. */
  replace(messageId: string, userId: string, model: string, vectors: readonly Float32Array[]): void {
    this.db.transaction(() => {
      if (!this.db.get('SELECT 1 AS ok FROM messages WHERE id = ?', messageId)) return;
      this.db.run('DELETE FROM message_vectors WHERE message_id = ?', messageId);
      const insert = this.db.raw.prepare(
        'INSERT INTO message_vectors (message_id, user_id, part, embedding, embedding_model) VALUES (?, ?, ?, ?, ?)',
      );
      vectors.forEach((vector, part) => insert.run(messageId, userId, part, vectorToBlob(vector), model));
    });
  }

  /** Every part vector of the user's messages that pass the filter, keyed by message rowid. */
  candidates(userId: string, model: string, filter: MessageFilter): MessageVector[] {
    const where = messageFilterSql(filter);
    return this.db
      .all<{ id: number; embedding: Uint8Array }>(
        `SELECT m.rowid AS id, v.embedding FROM message_vectors v JOIN messages m ON m.id = v.message_id
         WHERE v.user_id = ? AND v.embedding_model = ? AND ${where.sql}`,
        userId, model, ...where.params,
      )
      .map((row) => ({ id: row.id, vector: blobToVector(row.embedding) }));
  }
}
