import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Db } from '../../src/db/database';
import { createRepos, type Repos } from '../../src/db/repositories';
import type { Embedder } from '../../src/llm/types';
import { Ingestor } from '../../src/rag/ingest';
import { HybridSearch, MAX_PER_DOCUMENT } from '../../src/rag/search';
import { cosine, dot, normalize, selectTop, topK } from '../../src/rag/vector';
import { buildDocumentFtsQuery, buildFtsQuery, termStem } from '../../src/util/fts';
import { silentLogger } from '../helpers/fakes';

/** Topic embedder: one axis per topic, so «meaning» is fully controlled by the test. */
const TOPICS = ['аренд', 'борщ', 'диплом'];
class TopicEmbedder implements Embedder {
  readonly model = 'topic-1';
  calls = 0;
  failNext = false;
  shortNext = false;

  async embed(texts: readonly string[]): Promise<Float32Array[]> {
    this.calls += 1;
    if (this.failNext) {
      this.failNext = false;
      throw new Error('embedder down');
    }
    const vectors = texts.map((text) => {
      const lower = text.toLowerCase();
      const v = new Float32Array(TOPICS.length + 1);
      TOPICS.forEach((topic, i) => {
        v[i] = lower.includes(topic) ? 3 : 0;
      });
      v[TOPICS.length] = 0.1;
      return v;
    });
    if (this.shortNext) {
      this.shortNext = false;
      return vectors.slice(1);
    }
    return vectors;
  }
}

describe('vector helpers', () => {
  it('dot product of unit vectors ranks exactly like cosine', () => {
    const rng = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32) - 0.5;
    const next = rng(7);
    const make = () => Float32Array.from({ length: 16 }, next);
    const query = make();
    const items = Array.from({ length: 50 }, (_, id) => ({ id, vector: make() }));
    const byCosine = topK(query, items, 10).map((hit) => hit.id);
    const unit = items.map((item) => ({ id: item.id, vector: normalize(item.vector) }));
    const byDot = selectTop(unit, (item) => dot(normalize(query), item.vector), 10);
    expect(byDot.map((hit) => hit.item.id)).toEqual(byCosine);
    expect(byDot[0]!.score).toBeCloseTo(cosine(query, items[byCosine[0]!]!.vector), 5);
  });

  it('selectTop returns the k best in order and handles edge sizes', () => {
    expect(selectTop([3, 9, 1, 7, 5], (n) => n, 3).map((hit) => hit.item)).toEqual([9, 7, 5]);
    expect(selectTop([1, 2], (n) => n, 5).map((hit) => hit.item)).toEqual([2, 1]);
    expect(selectTop([1, 2], (n) => n, 0)).toEqual([]);
    expect(selectTop([], (n: number) => n, 3)).toEqual([]);
  });
});

describe('Russian stemming', () => {
  const stemOf = (query: string) => buildFtsQuery(query);

  it.each([
    ['предзащита', 'предзащиту', 'предзащиты'],
    ['папка', 'папку', 'папки'],
    ['школа', 'школы', 'школу'],
    ['договор', 'договора', 'договоре'],
  ])('gives %s, %s and %s the same prefix', (...forms) => {
    const stems = new Set(forms.map((form) => stemOf(form)));
    expect(stems.size).toBe(1);
    for (const form of forms) expect(form.startsWith(termStem(form))).toBe(true);
  });

  it('keeps short words, Latin terms and numbers as before', () => {
    expect(buildFtsQuery('ИП 47 дом')).toBe('"ип" OR "47" OR "дом"');
    expect(buildFtsQuery('Contract 2026 plan')).toBe('"contra"* OR "2026"* OR "plan"*');
    expect(termStem('ип')).toBe('ип');
    expect(termStem('hello')).toBe('hello');
  });

  it('drops stop words for documents but keeps a query made only of them', () => {
    expect(buildDocumentFtsQuery('что такое аренда для офиса')).toBe('"тако"* OR "аренд"* OR "офис"*');
    expect(buildDocumentFtsQuery('что это')).toBe('"что" OR "это"');
  });
});

describe('document search and reindexing', () => {
  let dir: string;
  let db: Db;
  let repos: Repos;
  let embedder: TopicEmbedder;
  let search: HybridSearch;
  let userId: string;
  let counter = 0;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'fida-rag-'));
    db = new Db(path.join(dir, 'test.db'));
    repos = createRepos(db, () => new Date('2026-12-01T10:00:00Z'));
    userId = repos.users.create({ email: 'a@example.com', name: 'Анна', passwordHash: 'x' }).id;
    embedder = new TopicEmbedder();
    search = new HybridSearch(repos.chunks, embedder, silentLogger);
  });
  afterEach(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  async function addDocument(name: string, texts: string[], model: Embedder | null = embedder): Promise<string> {
    counter += 1;
    const file = repos.files.insert({ userId, name, mime: 'text/plain', size: 1, kind: 'document', path: `f${counter}` } as never);
    const doc = repos.documents.insert({ userId, projectId: null, fileId: (file as { id: string }).id, name, mime: 'text/plain', size: 1 });
    const vectors = model ? await model.embed(texts) : null;
    repos.chunks.insertMany({
      documentId: doc.id, userId, projectId: null, embeddingModel: model?.model ?? null,
      chunks: texts.map((text, idx) => ({ idx, text, embedding: vectors?.[idx] ?? null })),
    });
    repos.documents.markReady(doc.id, { chunkCount: texts.length, charCount: 10, embeddingModel: model?.model ?? null, preview: '' });
    return doc.id;
  }

  it('returns the relevant chunk for a relevant query', async () => {
    await addDocument('аренда.txt', ['Арендная плата составляет 350 000 тенге в месяц.']);
    await addDocument('борщ.txt', ['Борщ варят со свёклой и капустой.']);
    const hits = await search.search(userId, { kind: 'all' }, 'какая арендная плата?');
    expect(hits[0]).toMatchObject({ documentName: 'аренда.txt' });
  });

  it('returns nothing for an off-topic question', async () => {
    await addDocument('аренда.txt', ['Арендная плата составляет 350 000 тенге в месяц.']);
    await addDocument('борщ.txt', ['Борщ варят со свёклой и капустой.']);
    expect(await search.search(userId, { kind: 'all' }, 'что такое квантовая запутанность и как она работает?')).toEqual([]);
    expect(await new HybridSearch(repos.chunks, null, silentLogger).search(userId, { kind: 'all' }, 'как для что')).toEqual([]);
  });

  it('finds inflected forms of a short word', async () => {
    await addDocument('папка.txt', ['Положите бумаги в папку с договорами.']);
    const hits = await new HybridSearch(repos.chunks, null, silentLogger).search(userId, { kind: 'all' }, 'где папка');
    expect(hits).toHaveLength(1);
  });

  it('skips duplicate chunks and caps results per document', async () => {
    const same = 'Арендная плата составляет 350 000 тенге в месяц и вносится до пятого числа.';
    await addDocument('копия-1.txt', [same]);
    await addDocument('копия-2.txt', [same]);
    const many = Array.from({ length: 6 }, (_, i) => `Арендная плата за период номер ${i} зависит от условия ${i * 7} договора.`);
    await addDocument('большой.txt', many);
    const hits = await search.search(userId, { kind: 'all' }, 'арендная плата', 10);
    expect(hits.filter((hit) => hit.text === same)).toHaveLength(1);
    const perDocument = new Map<string, number>();
    hits.forEach((hit) => perDocument.set(hit.documentId, (perDocument.get(hit.documentId) ?? 0) + 1));
    expect(Math.max(...perDocument.values())).toBeLessThanOrEqual(MAX_PER_DOCUMENT);
  });

  it('serves vectors from cache and refreshes them after inserts and deletes', async () => {
    await addDocument('аренда.txt', ['Арендная плата составляет 350 000 тенге.']);
    const scope = { kind: 'all' } as const;
    const first = repos.chunks.vectors(userId, scope, embedder.model);
    expect(repos.chunks.vectors(userId, scope, embedder.model)).toBe(first);
    expect(Math.hypot(...first[0]!.vector)).toBeCloseTo(1, 5);

    const id = await addDocument('борщ.txt', ['Борщ варят со свёклой.']);
    expect(repos.chunks.vectors(userId, scope, embedder.model)).toHaveLength(2);
    repos.documents.delete(userId, id);
    expect(repos.chunks.vectors(userId, scope, embedder.model)).toHaveLength(1);
    expect(repos.chunks.vectors(userId, scope, 'other-model')).toHaveLength(0);
  });

  it('normalises legacy unnormalised rows on load', async () => {
    const id = await addDocument('аренда.txt', ['Арендная плата.']);
    const raw = new Float32Array([3, 4]);
    db.run('UPDATE chunks SET embedding = ? WHERE document_id = ?', new Uint8Array(raw.buffer), id);
    repos.documents.markReady(id, { chunkCount: 1, charCount: 1, embeddingModel: embedder.model, preview: '' });
    const [loaded] = repos.chunks.vectors(userId, { kind: 'all' }, embedder.model);
    expect(Array.from(loaded!.vector)).toEqual([expect.closeTo(0.6, 5), expect.closeTo(0.8, 5)]);
  });

  describe('ingest embedding failures', () => {
    it('reindexMissing embeds chunks left without vectors and chunks from an old model', async () => {
      const ingestor = new Ingestor(repos, embedder, silentLogger);
      const missing = await addDocument('аренда.txt', ['Арендная плата 350 тенге.', 'Срок аренды один год.'], null);
      const old: Embedder = { model: 'old-model', embed: async (texts) => texts.map(() => new Float32Array([1, 0, 0, 0])) };
      await addDocument('борщ.txt', ['Борщ со свёклой.'], old);
      expect(repos.chunks.vectors(userId, { kind: 'all' }, embedder.model)).toHaveLength(0);

      expect(await ingestor.reindexMissing()).toBe(3);
      expect(repos.chunks.vectors(userId, { kind: 'all' }, embedder.model)).toHaveLength(3);
      expect(repos.documents.get(userId, missing)?.embedding_model).toBe(embedder.model);
      expect(await ingestor.reindexMissing()).toBe(0);
      expect(embedder.calls).toBe(1);
    });

    it('keeps chunks pending when the embedder fails or returns too few vectors, then recovers', async () => {
      const ingestor = new Ingestor(repos, embedder, silentLogger);
      await addDocument('аренда.txt', ['Арендная плата.', 'Срок аренды.'], null);
      embedder.failNext = true;
      expect(await ingestor.reindexMissing()).toBe(0);
      embedder.shortNext = true;
      expect(await ingestor.reindexMissing()).toBe(0);
      expect(repos.chunks.vectors(userId, { kind: 'all' }, embedder.model)).toHaveLength(0);
      expect(await ingestor.reindexMissing()).toBe(2);
    });

    it('is a no-op without an embedder', async () => {
      const ingestor = new Ingestor(repos, null, silentLogger);
      await addDocument('аренда.txt', ['Арендная плата.'], null);
      expect(await ingestor.reindexMissing()).toBe(0);
      ingestor.startReindexing();
      ingestor.stopReindexing();
    });

    it('treats a short embedding response at upload as a failure and indexes later', async () => {
      const ingestor = new Ingestor(repos, embedder, silentLogger);
      embedder.shortNext = true;
      const file = repos.files.insert({ userId, name: 'a.txt', mime: 'text/plain', size: 1, kind: 'document', path: 'z' } as never) as { id: string };
      const doc = repos.documents.insert({ userId, projectId: null, fileId: file.id, name: 'a.txt', mime: 'text/plain', size: 1 });
      const text = `${'Арендная плата за месяц. '.repeat(120)}\n\n${'Срок аренды по договору. '.repeat(120)}`;
      ingestor.enqueue(doc, Buffer.from(text));
      await ingestor.whenIdle();
      const row = repos.documents.get(userId, doc.id)!;
      expect(row.status).toBe('ready');
      expect(row.embedding_model).toBeNull();
      expect(repos.chunks.vectors(userId, { kind: 'all' }, embedder.model)).toHaveLength(0);
      expect(await ingestor.reindexMissing()).toBe(row.chunk_count);
      expect(repos.documents.get(userId, doc.id)?.embedding_model).toBe(embedder.model);
    });
  });
});
