import { existsSync, renameSync } from 'node:fs';
import path from 'node:path';

export const DB_FILE = 'fida.db';
/** Так база называлась до переименования продукта (Mnema → Fida). */
const LEGACY_DB_FILE = 'mnema.db';

/**
 * Путь к файлу базы. Старая база mnema.db переносится в fida.db вместе с журналом WAL —
 * иначе после переименования сервер начал бы с пустой базой и аккаунты пропали бы.
 */
export function databaseFile(dataDir: string): string {
  const current = path.join(dataDir, DB_FILE);
  const legacy = path.join(dataDir, LEGACY_DB_FILE);
  if (!existsSync(current) && existsSync(legacy)) {
    for (const suffix of ['', '-wal', '-shm']) {
      if (existsSync(legacy + suffix)) renameSync(legacy + suffix, current + suffix);
    }
  }
  return current;
}
