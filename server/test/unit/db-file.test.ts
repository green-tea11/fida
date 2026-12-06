import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { databaseFile } from '../../src/db/file';

describe('database file after the product was renamed', () => {
  let dir = '';
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('moves the old mnema.db with its WAL journal to fida.db, so accounts and chats are kept', () => {
    dir = mkdtempSync(path.join(tmpdir(), 'fida-dbfile-'));
    writeFileSync(path.join(dir, 'mnema.db'), 'db');
    writeFileSync(path.join(dir, 'mnema.db-wal'), 'wal');
    const file = databaseFile(dir);
    expect(file).toBe(path.join(dir, 'fida.db'));
    expect(readFileSync(file, 'utf8')).toBe('db');
    expect(readFileSync(`${file}-wal`, 'utf8')).toBe('wal');
    expect(existsSync(path.join(dir, 'mnema.db'))).toBe(false);
  });

  it('never overwrites an existing fida.db with the old file', () => {
    dir = mkdtempSync(path.join(tmpdir(), 'fida-dbfile-'));
    writeFileSync(path.join(dir, 'fida.db'), 'new');
    writeFileSync(path.join(dir, 'mnema.db'), 'old');
    expect(readFileSync(databaseFile(dir), 'utf8')).toBe('new');
    expect(existsSync(path.join(dir, 'mnema.db'))).toBe(true);
  });

  it('starts a fresh fida.db when there is nothing to move', () => {
    dir = mkdtempSync(path.join(tmpdir(), 'fida-dbfile-'));
    expect(databaseFile(dir)).toBe(path.join(dir, 'fida.db'));
  });
});
