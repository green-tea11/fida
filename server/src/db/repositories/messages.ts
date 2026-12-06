import type { Db } from '../database';
import { newId, parseJson, toIso, type Clock } from '../../util/common';
import { messageFilterSql, type MessageFilter } from './message-vectors';
import type { MessageStatus, Source, ToolEvent } from '../../types';

export interface MessageRow {
  id: string;
  chat_id: string;
  user_id: string;
  role: 'user' | 'assistant';
  content: string;
  attachment_ids: string;
  sources: string;
  tools: string;
  status: MessageStatus;
  created_at: string;
  seq: number;
}

/** Message as used inside the server, with JSON columns decoded. */
export interface StoredMessage {
  id: string;
  chatId: string;
  userId: string;
  role: 'user' | 'assistant';
  content: string;
  attachmentIds: string[];
  sources: Source[];
  tools: ToolEvent[];
  status: MessageStatus;
  createdAt: string;
}

export interface NewMessage {
  id?: string;
  chatId: string;
  userId: string;
  role: 'user' | 'assistant';
  content: string;
  attachmentIds?: string[];
  sources?: Source[];
  tools?: ToolEvent[];
  status?: MessageStatus;
}

export interface RankedMessage extends StoredMessage {
  rowid: number;
  seq: number;
}

function decode(row: MessageRow): StoredMessage {
  return {
    id: row.id,
    chatId: row.chat_id,
    userId: row.user_id,
    role: row.role,
    content: row.content,
    attachmentIds: parseJson<string[]>(row.attachment_ids, []),
    sources: parseJson<Source[]>(row.sources, []),
    tools: parseJson<ToolEvent[]>(row.tools, []),
    status: row.status,
    createdAt: row.created_at,
  };
}

export class MessagesRepo {
  constructor(private readonly db: Db, private readonly clock: Clock) {}

  listByChat(chatId: string): StoredMessage[] {
    return this.db.all<MessageRow>('SELECT * FROM messages WHERE chat_id = ? ORDER BY seq', chatId).map(decode);
  }

  get(id: string): StoredMessage | undefined {
    const row = this.db.get<MessageRow>('SELECT * FROM messages WHERE id = ?', id);
    return row ? decode(row) : undefined;
  }

  insert(input: NewMessage): StoredMessage {
    const id = input.id ?? newId();
    const seqRow = this.db.get<{ n: number | null }>('SELECT MAX(seq) AS n FROM messages WHERE chat_id = ?', input.chatId);
    this.db.run(
      `INSERT INTO messages (id, chat_id, user_id, role, content, attachment_ids, sources, tools, status, created_at, seq)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      input.chatId,
      input.userId,
      input.role,
      input.content,
      JSON.stringify(input.attachmentIds ?? []),
      JSON.stringify(input.sources ?? []),
      JSON.stringify(input.tools ?? []),
      input.status ?? 'complete',
      toIso(this.clock()),
      (seqRow?.n ?? 0) + 1,
    );
    return this.get(id) as StoredMessage;
  }

  delete(id: string): void {
    this.db.run('DELETE FROM messages WHERE id = ?', id);
  }

  /** Deletes several messages atomically: all or none. */
  deleteMany(ids: readonly string[]): void {
    if (ids.length === 0) return;
    this.db.transaction(() => {
      for (const id of ids) this.db.run('DELETE FROM messages WHERE id = ?', id);
    });
  }

  /** Rowids of the user's messages matching an FTS5 expression, best BM25 first. */
  keywordRanking(userId: string, fts: string, filter: MessageFilter, limit: number): number[] {
    const where = messageFilterSql(filter);
    return this.db
      .all<{ id: number }>(
        `SELECT m.rowid AS id FROM messages_fts f JOIN messages m ON m.rowid = f.rowid
         WHERE messages_fts MATCH ? AND m.user_id = ? AND ${where.sql}
         ORDER BY bm25(messages_fts) LIMIT ?`,
        fts, userId, ...where.params, limit,
      )
      .map((row) => row.id);
  }

  /** Messages by rowid (any order), with their position in the chat. */
  byRowids(rowids: readonly number[]): RankedMessage[] {
    if (rowids.length === 0) return [];
    const marks = rowids.map(() => '?').join(', ');
    return this.db
      .all<MessageRow & { rowid: number }>(`SELECT rowid, * FROM messages WHERE rowid IN (${marks})`, ...rowids)
      .map((row) => ({ ...decode(row), rowid: row.rowid, seq: row.seq }));
  }

  /** Of these chats, the ones where the assistant called any of the given tools. */
  chatsUsingTools(chatIds: readonly string[], toolNames: readonly string[]): Set<string> {
    if (chatIds.length === 0 || toolNames.length === 0) return new Set();
    const chats = chatIds.map(() => '?').join(', ');
    const tools = toolNames.map(() => 'tools LIKE ?').join(' OR ');
    const rows = this.db.all<{ chat_id: string }>(
      `SELECT DISTINCT chat_id FROM messages WHERE role = 'assistant' AND chat_id IN (${chats}) AND (${tools})`,
      ...chatIds,
      ...toolNames.map((name) => `%"name":"${name}"%`),
    );
    return new Set(rows.map((row) => row.chat_id));
  }

  /** The closest message before or after a position in a chat. */
  neighbour(chatId: string, seq: number, direction: 'before' | 'after'): StoredMessage | undefined {
    const row = direction === 'before'
      ? this.db.get<MessageRow>('SELECT * FROM messages WHERE chat_id = ? AND seq < ? ORDER BY seq DESC LIMIT 1', chatId, seq)
      : this.db.get<MessageRow>('SELECT * FROM messages WHERE chat_id = ? AND seq > ? ORDER BY seq LIMIT 1', chatId, seq);
    return row ? decode(row) : undefined;
  }
}
