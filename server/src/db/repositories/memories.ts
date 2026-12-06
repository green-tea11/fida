import type { Db } from '../database';
import { newId, toIso, type Clock } from '../../util/common';

export interface MemoryRow {
  id: string;
  user_id: string;
  text: string;
  source_chat_id: string | null;
  created_at: string;
}

const normalizeText = (text: string): string => text.toLowerCase().replace(/[\s.!,;:]+/g, ' ').trim();

/** Long-term memory cap per user: memories go into every system prompt. */
export const MEMORY_LIMIT = 200;

export type AddMemoryResult = { kind: 'created' | 'existing'; row: MemoryRow } | { kind: 'full' };

export class MemoriesRepo {
  constructor(private readonly db: Db, private readonly clock: Clock) {}

  list(userId: string, limit = 500): MemoryRow[] {
    return this.db.all<MemoryRow>(
      'SELECT * FROM memories WHERE user_id = ? ORDER BY created_at DESC LIMIT ?', userId, limit,
    );
  }

  /**
   * Adds a memory unless an equivalent one exists. When the user already has MEMORY_LIMIT facts the
   * new one is refused (not evicting old ones), so injected facts cannot push out real memories.
   */
  add(userId: string, text: string, sourceChatId: string | null): AddMemoryResult {
    const wanted = normalizeText(text);
    const current = this.list(userId, MEMORY_LIMIT + 1);
    const existing = current.find((row) => normalizeText(row.text) === wanted);
    if (existing) return { kind: 'existing', row: existing };
    if (current.length >= MEMORY_LIMIT) return { kind: 'full' };
    const row: MemoryRow = {
      id: newId(),
      user_id: userId,
      text: text.trim(),
      source_chat_id: sourceChatId,
      created_at: toIso(this.clock()),
    };
    this.db.run(
      'INSERT INTO memories (id, user_id, text, source_chat_id, created_at) VALUES (?, ?, ?, ?, ?)',
      row.id, row.user_id, row.text, row.source_chat_id, row.created_at,
    );
    return { kind: 'created', row };
  }

  delete(userId: string, id: string): boolean {
    return this.db.run('DELETE FROM memories WHERE id = ? AND user_id = ?', id, userId).changes > 0;
  }

  count(userId: string): number {
    return this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM memories WHERE user_id = ?', userId)?.n ?? 0;
  }
}
