import type { Db } from '../database';
import { newId, parseJson, toIso, type Clock } from '../../util/common';
import type { AttachmentKind } from '../../types';

export interface FileMeta {
  frames?: string[];
  transcript?: string;
  generated?: boolean;
}

export interface FileRow {
  id: string;
  user_id: string;
  kind: AttachmentKind;
  name: string;
  mime: string;
  size: number;
  width: number | null;
  height: number | null;
  duration_ms: number | null;
  meta: string;
  extracted_text: string | null;
  created_at: string;
}

export interface StoredFile {
  id: string;
  userId: string;
  kind: AttachmentKind;
  name: string;
  mime: string;
  size: number;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  meta: FileMeta;
  extractedText: string | null;
  createdAt: string;
}

export interface NewFile {
  id?: string;
  userId: string;
  kind: AttachmentKind;
  name: string;
  mime: string;
  size: number;
  width?: number | null;
  height?: number | null;
  durationMs?: number | null;
  meta?: FileMeta;
  extractedText?: string | null;
}

function decode(row: FileRow): StoredFile {
  return {
    id: row.id,
    userId: row.user_id,
    kind: row.kind,
    name: row.name,
    mime: row.mime,
    size: row.size,
    width: row.width,
    height: row.height,
    durationMs: row.duration_ms,
    meta: parseJson<FileMeta>(row.meta, {}),
    extractedText: row.extracted_text,
    createdAt: row.created_at,
  };
}

export class FilesRepo {
  constructor(private readonly db: Db, private readonly clock: Clock) {}

  insert(input: NewFile): StoredFile {
    const id = input.id ?? newId();
    this.db.run(
      `INSERT INTO files (id, user_id, kind, name, mime, size, width, height, duration_ms, meta, extracted_text, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      input.userId,
      input.kind,
      input.name,
      input.mime,
      input.size,
      input.width ?? null,
      input.height ?? null,
      input.durationMs ?? null,
      JSON.stringify(input.meta ?? {}),
      input.extractedText ?? null,
      toIso(this.clock()),
    );
    return this.byId(id) as StoredFile;
  }

  /** Pictures the assistant generated for this user since the moment given (for the daily limit). */
  countGeneratedImagesSince(userId: string, since: Date): number {
    const row = this.db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM files
       WHERE user_id = ? AND kind = 'image' AND json_extract(meta, '$.generated') = 1 AND created_at >= ?`,
      userId,
      toIso(since),
    );
    return row?.n ?? 0;
  }

  /** Lookup without ownership check — only for signed downloads and internal use. */
  byId(id: string): StoredFile | undefined {
    const row = this.db.get<FileRow>('SELECT * FROM files WHERE id = ?', id);
    return row ? decode(row) : undefined;
  }

  get(userId: string, id: string): StoredFile | undefined {
    const row = this.db.get<FileRow>('SELECT * FROM files WHERE id = ? AND user_id = ?', id, userId);
    return row ? decode(row) : undefined;
  }

  /** Returns the user's files in the order of `ids`, skipping unknown or foreign ids. */
  getMany(userId: string, ids: readonly string[]): StoredFile[] {
    return ids
      .map((id) => this.get(userId, id))
      .filter((file): file is StoredFile => file !== undefined);
  }

  delete(id: string): void {
    this.db.run('DELETE FROM files WHERE id = ?', id);
  }

  idsForUser(userId: string): string[] {
    return this.db.all<{ id: string }>('SELECT id FROM files WHERE user_id = ?', userId).map((row) => row.id);
  }
}
