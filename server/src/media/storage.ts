import { createReadStream, mkdirSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ReadStream } from 'node:fs';

const ID_PATTERN = /^[0-9a-f-]{36}$/i;

/** Stores file bytes on disk under generated ids only, so names never reach the file system. */
export class FileStorage {
  private readonly dir: string;

  constructor(dataDir: string) {
    this.dir = path.join(dataDir, 'files');
    mkdirSync(this.dir, { recursive: true });
  }

  private pathFor(id: string): string {
    if (!ID_PATTERN.test(id)) throw new Error('Некорректный идентификатор файла');
    return path.join(this.dir, id);
  }

  async write(id: string, data: Buffer): Promise<void> {
    await writeFile(this.pathFor(id), data);
  }

  read(id: string): Promise<Buffer> {
    return readFile(this.pathFor(id));
  }

  stream(id: string, range?: { start: number; end: number }): ReadStream {
    return createReadStream(this.pathFor(id), range);
  }

  async remove(id: string): Promise<void> {
    await rm(this.pathFor(id), { force: true });
  }
}
