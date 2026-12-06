import type { Db } from '../database';
import { newId, toIso, type Clock } from '../../util/common';

export interface ProjectRow {
  id: string;
  user_id: string;
  name: string;
  description: string;
  instructions: string;
  created_at: string;
  updated_at: string;
  chat_count: number;
  document_count: number;
}

export interface ProjectPatch {
  name?: string;
  description?: string;
  instructions?: string;
}

const SELECT = `
  SELECT p.*,
    (SELECT COUNT(*) FROM chats c WHERE c.project_id = p.id) AS chat_count,
    (SELECT COUNT(*) FROM documents d WHERE d.project_id = p.id) AS document_count
  FROM projects p`;

export class ProjectsRepo {
  constructor(private readonly db: Db, private readonly clock: Clock) {}

  list(userId: string): ProjectRow[] {
    return this.db.all<ProjectRow>(`${SELECT} WHERE p.user_id = ? ORDER BY p.updated_at DESC`, userId);
  }

  get(userId: string, id: string): ProjectRow | undefined {
    return this.db.get<ProjectRow>(`${SELECT} WHERE p.user_id = ? AND p.id = ?`, userId, id);
  }

  create(userId: string, input: Required<ProjectPatch>): ProjectRow {
    const id = newId();
    const now = toIso(this.clock());
    this.db.run(
      `INSERT INTO projects (id, user_id, name, description, instructions, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      id, userId, input.name, input.description, input.instructions, now, now,
    );
    return this.get(userId, id) as ProjectRow;
  }

  update(userId: string, id: string, patch: ProjectPatch): ProjectRow | undefined {
    const current = this.get(userId, id);
    if (!current) return undefined;
    const next = { ...current, ...patch };
    this.db.run(
      'UPDATE projects SET name = ?, description = ?, instructions = ?, updated_at = ? WHERE id = ? AND user_id = ?',
      next.name, next.description, next.instructions, toIso(this.clock()), id, userId,
    );
    return this.get(userId, id);
  }

  touch(id: string): void {
    this.db.run('UPDATE projects SET updated_at = ? WHERE id = ?', toIso(this.clock()), id);
  }

  delete(userId: string, id: string): boolean {
    return this.db.run('DELETE FROM projects WHERE id = ? AND user_id = ?', id, userId).changes > 0;
  }
}
