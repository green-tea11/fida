import type { Logger } from 'pino';
import type { ChunkHit, ChunksRepo } from '../db/repositories/chunks';
import type { DocumentScope } from '../db/repositories/documents';
import type { Embedder } from '../llm/types';
import { buildDocumentFtsQuery } from '../util/fts';
import { reciprocalRankFusion } from './fusion';
import { dot, normalize, selectTop } from './vector';

export interface SearchResult {
  documentId: string;
  documentName: string;
  chunkIndex: number;
  text: string;
  score: number;
}

const CANDIDATES = 30;
/** Cosine below this is noise for modern embedding models. */
const MIN_COSINE = 0.2;
/** Vector hits far below the best one are noise: every chunk is "somewhat similar" to any query. */
const COSINE_SPREAD = 0.15;
/** A chunk with no query word in it must be at least this close in meaning, otherwise it is off-topic. */
const SEMANTIC_ONLY_COSINE = 0.35;
/** One document (or its twin uploaded twice) must not fill every slot. */
export const MAX_PER_DOCUMENT = 3;
/** Word-set overlap at which two chunks count as the same text. */
const DUPLICATE_OVERLAP = 0.85;

const words = (text: string): Set<string> => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);

function overlap(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  a.forEach((word) => {
    if (b.has(word)) shared += 1;
  });
  return shared / (a.size + b.size - shared);
}

/**
 * Hybrid retrieval: BM25 over FTS5 finds exact words (contract numbers, surnames), cosine over
 * embeddings finds meaning; Reciprocal Rank Fusion merges the two rankings. Chunks that match
 * neither a query word nor the meaning closely are dropped, so an off-topic question finds nothing.
 */
export class HybridSearch {
  constructor(
    private readonly chunks: ChunksRepo,
    private readonly embedder: Embedder | null,
    private readonly logger: Logger,
  ) {}

  async search(userId: string, scope: DocumentScope, query: string, limit = 6, signal?: AbortSignal): Promise<SearchResult[]> {
    const fts = buildDocumentFtsQuery(query);
    const keywordIds = fts ? this.chunks.keywordSearch(userId, scope, fts, CANDIDATES).map((hit) => hit.id) : [];
    const vector = await this.vectorRanking(userId, scope, query, signal);
    const keywordSet = new Set(keywordIds);
    const fused = reciprocalRankFusion([keywordIds, vector.map((hit) => hit.id)]).filter(
      (entry) => keywordSet.has(entry.id) || (vector.find((hit) => hit.id === entry.id)?.score ?? 0) >= SEMANTIC_ONLY_COSINE,
    );
    const scores = new Map(fused.map((entry) => [entry.id, entry.score]));
    const hits = this.chunks.byIds(fused.map((entry) => entry.id));
    return diversify(hits, limit).map((hit) => ({
      documentId: hit.documentId,
      documentName: hit.documentName,
      chunkIndex: hit.idx,
      text: hit.text,
      score: Number((scores.get(hit.id) ?? 0).toFixed(5)),
    }));
  }

  private async vectorRanking(userId: string, scope: DocumentScope, query: string, signal?: AbortSignal): Promise<{ id: number; score: number }[]> {
    if (!this.embedder) return [];
    const candidates = this.chunks.vectors(userId, scope, this.embedder.model);
    if (candidates.length === 0) return [];
    try {
      const [raw] = await this.embedder.embed([query], signal);
      if (!raw) return [];
      const unit = normalize(raw);
      const hits = selectTop(candidates, (candidate) => dot(unit, candidate.vector), CANDIDATES).map((hit) => ({ id: hit.item.id, score: hit.score }));
      const floor = Math.max(MIN_COSINE, (hits[0]?.score ?? 0) - COSINE_SPREAD);
      return hits.filter((hit) => hit.score >= floor);
    } catch (error) {
      this.logger.warn({ err: error }, 'Векторный поиск недоступен, используется только поиск по словам');
      return [];
    }
  }
}

/** Keeps the ranking order, skips near-duplicate chunks and caps the chunks taken from one document. */
function diversify(hits: readonly ChunkHit[], limit: number): ChunkHit[] {
  const kept: { hit: ChunkHit; words: Set<string> }[] = [];
  const perDocument = new Map<string, number>();
  for (const hit of hits) {
    if (kept.length >= limit) break;
    if ((perDocument.get(hit.documentId) ?? 0) >= MAX_PER_DOCUMENT) continue;
    const hitWords = words(hit.text);
    if (kept.some((other) => overlap(hitWords, other.words) >= DUPLICATE_OVERLAP)) continue;
    kept.push({ hit, words: hitWords });
    perDocument.set(hit.documentId, (perDocument.get(hit.documentId) ?? 0) + 1);
  }
  return kept.map((entry) => entry.hit);
}
