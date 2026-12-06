/** Stores a vector as little-endian float32 bytes. */
export function vectorToBlob(vector: Float32Array): Uint8Array {
  return new Uint8Array(vector.buffer.slice(vector.byteOffset, vector.byteOffset + vector.byteLength));
}

export function blobToVector(blob: Uint8Array): Float32Array {
  const copy = blob.buffer.slice(blob.byteOffset, blob.byteOffset + blob.byteLength);
  return new Float32Array(copy);
}

export function normalize(vector: Float32Array): Float32Array {
  let sum = 0;
  for (let i = 0; i < vector.length; i += 1) sum += (vector[i] ?? 0) ** 2;
  const norm = Math.sqrt(sum);
  if (norm === 0) return new Float32Array(vector);
  return vector.map((value) => value / norm);
}

/** Cosine similarity; returns 0 for vectors of different length or zero norm. */
export function cosine(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/** Dot product; for unit-length vectors it equals the cosine. 0 for vectors of different length. */
export function dot(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) return 0;
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) sum += (a[i] as number) * (b[i] as number);
  return sum;
}

/**
 * The `k` best-scoring items, best first, without sorting everything: a small sorted buffer
 * is kept and only items that beat its worst entry are inserted (ties keep the earlier item).
 */
export function selectTop<T>(items: Iterable<T>, score: (item: T) => number, k: number): { item: T; score: number }[] {
  if (k <= 0) return [];
  const best: { item: T; score: number }[] = [];
  for (const item of items) {
    const value = score(item);
    if (best.length === k && value <= (best[k - 1] as { score: number }).score) continue;
    let position = best.length;
    while (position > 0 && (best[position - 1] as { score: number }).score < value) position -= 1;
    best.splice(position, 0, { item, score: value });
    if (best.length > k) best.pop();
  }
  return best;
}

/** Indices of the `k` most similar vectors, best first. */
export function topK(query: Float32Array, candidates: readonly { id: number; vector: Float32Array }[], k: number): { id: number; score: number }[] {
  return candidates
    .map((candidate) => ({ id: candidate.id, score: cosine(query, candidate.vector) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
}
