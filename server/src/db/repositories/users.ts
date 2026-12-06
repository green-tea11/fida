import type { Db } from '../database';
import { newId, toIso, type Clock } from '../../util/common';

export interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  created_at: string;
}

export class UsersRepo {
  constructor(private readonly db: Db, private readonly clock: Clock) {}

  create(input: { email: string; name: string; passwordHash: string }): UserRow {
    const row: UserRow = {
      id: newId(),
      email: input.email,
      name: input.name,
      password_hash: input.passwordHash,
      created_at: toIso(this.clock()),
    };
    this.db.run(
      'INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)',
      row.id, row.email, row.name, row.password_hash, row.created_at,
    );
    return row;
  }

  /** True when the server has no accounts yet (the first one may always be created). */
  isEmpty(): boolean {
    return this.db.get<{ id: string }>('SELECT id FROM users LIMIT 1') === undefined;
  }

  findByEmail(email: string): UserRow | undefined {
    return this.db.get<UserRow>('SELECT * FROM users WHERE email = ?', email);
  }

  findById(id: string): UserRow | undefined {
    return this.db.get<UserRow>('SELECT * FROM users WHERE id = ?', id);
  }

  updateName(id: string, name: string): UserRow | undefined {
    this.db.run('UPDATE users SET name = ? WHERE id = ?', name, id);
    return this.findById(id);
  }

  delete(id: string): void {
    this.db.run('DELETE FROM users WHERE id = ?', id);
  }
}

export class SessionsRepo {
  constructor(private readonly db: Db) {}

  create(tokenHash: string, userId: string, createdAt: Date, expiresAt: Date): void {
    this.db.run(
      'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
      tokenHash, userId, toIso(createdAt), toIso(expiresAt),
    );
  }

  findUserId(tokenHash: string, now: Date): string | undefined {
    const row = this.db.get<{ user_id: string }>(
      'SELECT user_id FROM sessions WHERE token_hash = ? AND expires_at > ?',
      tokenHash, toIso(now),
    );
    return row?.user_id;
  }

  delete(tokenHash: string): void {
    this.db.run('DELETE FROM sessions WHERE token_hash = ?', tokenHash);
  }

  deleteExpired(now: Date): void {
    this.db.run('DELETE FROM sessions WHERE expires_at <= ?', toIso(now));
  }
}
