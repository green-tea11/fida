import type { Db, Param } from '../database';
import { newId, toIso, type Clock } from '../../util/common';
import { buildFtsQuery } from '../../util/fts';

export interface ChatRow {
  id: string;
  user_id: string;
  project_id: string | null;
  title: string;
  kind: 'chat' | 'task';
  pinned: number;
  unread: number;
  titled: number;
  created_at: string;
  updated_at: string;
  preview: string | null;
}

export interface ChatListFilter {
  projectId?: string;
  q?: string;
  limit?: number;
}

export const DEFAULT_CHAT_TITLE = 'Новый чат';

export interface RecentChat {
  id: string;
  title: string;
  kind: 'chat' | 'task';
  projectName: string | null;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  firstQuestion: string | null;
}

export interface RecentFilter {
  excludeChatId: string | null;
  /** Only chats with a message in [after, before); ISO instants. */
  after?: string | null;
  before?: string | null;
  limit: number;
}

const SELECT = `
  SELECT c.*,
    (SELECT substr(m.content, 1, 160) FROM messages m WHERE m.chat_id = c.id ORDER BY m.seq DESC LIMIT 1) AS preview
  FROM chats c`;

export class ChatsRepo {
  constructor(private readonly db: Db, private readonly clock: Clock) {}

  list(userId: string, filter: ChatListFilter): ChatRow[] {
    const where: string[] = ['c.user_id = ?'];
    const params: Param[] = [userId];
    if (filter.projectId === 'none') {
      where.push('c.project_id IS NULL');
    } else if (filter.projectId) {
      where.push('c.project_id = ?');
      params.push(filter.projectId);
    }
    const q = filter.q?.trim();
    if (q) {
      const fts = buildFtsQuery(q);
      const titleClause = 'c.title LIKE ?';
      params.push(`%${q}%`);
      if (fts) {
        where.push(`(${titleClause} OR c.id IN (
          SELECT m.chat_id FROM messages_fts f JOIN messages m ON m.rowid = f.rowid
          WHERE messages_fts MATCH ? AND m.user_id = ?))`);
        params.push(fts, userId);
      } else {
        where.push(titleClause);
      }
    }
    params.push(Math.min(Math.max(filter.limit ?? 200, 1), 500));
    return this.db.all<ChatRow>(
      `${SELECT} WHERE ${where.join(' AND ')} ORDER BY c.pinned DESC, c.updated_at DESC LIMIT ?`,
      ...params,
    );
  }

  get(userId: string, id: string): ChatRow | undefined {
    return this.db.get<ChatRow>(`${SELECT} WHERE c.user_id = ? AND c.id = ?`, userId, id);
  }

  create(input: { userId: string; projectId: string | null; title?: string; kind?: 'chat' | 'task' }): ChatRow {
    const id = newId();
    const now = toIso(this.clock());
    const title = input.title?.trim() || DEFAULT_CHAT_TITLE;
    this.db.run(
      `INSERT INTO chats (id, user_id, project_id, title, kind, titled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      id, input.userId, input.projectId, title, input.kind ?? 'chat', input.title?.trim() ? 1 : 0, now, now,
    );
    return this.get(input.userId, id) as ChatRow;
  }

  update(
    userId: string,
    id: string,
    patch: { title?: string; pinned?: boolean; projectId?: string | null },
  ): ChatRow | undefined {
    const current = this.get(userId, id);
    if (!current) return undefined;
    const title = patch.title?.trim() || current.title;
    const titled = patch.title?.trim() ? 1 : current.titled;
    const pinned = patch.pinned === undefined ? current.pinned : Number(patch.pinned);
    const projectId = patch.projectId === undefined ? current.project_id : patch.projectId;
    this.db.run(
      'UPDATE chats SET title = ?, titled = ?, pinned = ?, project_id = ? WHERE id = ? AND user_id = ?',
      title, titled, pinned, projectId, id, userId,
    );
    return this.get(userId, id);
  }

  setTitle(id: string, title: string): void {
    this.db.run('UPDATE chats SET title = ?, titled = 1 WHERE id = ?', title, id);
  }

  touch(id: string): void {
    this.db.run('UPDATE chats SET updated_at = ? WHERE id = ?', toIso(this.clock()), id);
  }

  setUnread(id: string, unread: boolean): void {
    this.db.run('UPDATE chats SET unread = ? WHERE id = ?', Number(unread), id);
  }

  delete(userId: string, id: string): boolean {
    return this.db.run('DELETE FROM chats WHERE id = ? AND user_id = ?', id, userId).changes > 0;
  }

  /** The user's chats with at least one message in the period, latest activity first. */
  recent(userId: string, filter: RecentFilter): RecentChat[] {
    const after = filter.after ?? null;
    const before = filter.before ?? null;
    return this.db.all<RecentChat>(
      `SELECT c.id, c.title, c.kind, p.name AS projectName, c.created_at AS createdAt, c.updated_at AS updatedAt,
         (SELECT COUNT(*) FROM messages m WHERE m.chat_id = c.id) AS messageCount,
         (SELECT substr(m.content, 1, 300) FROM messages m WHERE m.chat_id = c.id AND m.role = 'user' ORDER BY m.seq LIMIT 1) AS firstQuestion
       FROM chats c LEFT JOIN projects p ON p.id = c.project_id
       WHERE c.user_id = ? AND (? IS NULL OR c.id <> ?)
         AND EXISTS (SELECT 1 FROM messages m WHERE m.chat_id = c.id
           AND (? IS NULL OR m.created_at >= ?) AND (? IS NULL OR m.created_at < ?))
       ORDER BY c.updated_at DESC LIMIT ?`,
      userId, filter.excludeChatId, filter.excludeChatId, after, after, before, before, filter.limit,
    );
  }

  count(userId: string): number {
    return this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM chats WHERE user_id = ?', userId)?.n ?? 0;
  }
}
