import { blobToVector, normalize } from './vector';

/** One chunk vector held in memory: unit length, so a dot product is the cosine. */
export interface CachedVector {
  id: number;
  projectId: string | null;
  vector: Float32Array;
}

/** Per-user version counters: bumping one drops that user's cached vectors on the next search. */
const versions = new Map<string, number>();

export function invalidateUserVectors(userId: string): void {
  versions.set(userId, (versions.get(userId) ?? 0) + 1);
}

interface Entry {
  version: number;
  vectors: CachedVector[];
}

export interface VectorRow {
  id: number;
  project_id: string | null;
  embedding: Uint8Array;
}

/**
 * In-memory cache of normalised chunk vectors keyed by (userId, embedding model), so a search does
 * not read and decode every BLOB again. Old rows (stored without normalisation) are normalised on load.
 */
export class VectorCache {
  private readonly entries = new Map<string, Entry>();

  get(userId: string, model: string, load: () => VectorRow[]): CachedVector[] {
    const key = `${userId}\u0000${model}`;
    const version = versions.get(userId) ?? 0;
    const cached = this.entries.get(key);
    if (cached && cached.version === version) return cached.vectors;
    const vectors = load().map((row) => ({ id: row.id, projectId: row.project_id, vector: normalize(blobToVector(row.embedding)) }));
    this.entries.set(key, { version, vectors });
    return vectors;
  }
}
