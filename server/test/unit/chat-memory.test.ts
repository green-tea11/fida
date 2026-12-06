import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildInstructions, type PromptInput } from '../../src/agent/prompt';
import { readChatTool, recentChatsTool, searchChatsTool } from '../../src/agent/tools/chats';
import type { ToolContext } from '../../src/agent/tools';
import { Db } from '../../src/db/database';
import { createRepos, type Repos } from '../../src/db/repositories';
import type { ChatRow } from '../../src/db/repositories/chats';
import type { Embedder } from '../../src/llm/types';
import { MessageIndexer } from '../../src/memory/chat-index';
import { ChatSearch } from '../../src/memory/chat-search';
import { parseDateBound, relativeDay } from '../../src/util/dates';
import { FakeEmbedder, silentLogger } from '../helpers/fakes';

const TZ = 'Europe/Moscow';
const NOW = new Date('2026-12-03T09:00:00Z'); // 12:00 in Moscow

describe('date bounds and relative days', () => {
  it('reads dates in the user’s time zone', () => {
    expect(parseDateBound('2026-12-03', NOW, TZ)).toBe('2026-12-02T21:00:00.000Z');
    expect(parseDateBound('today', NOW, TZ)).toBe('2026-12-02T21:00:00.000Z');
    expect(parseDateBound('сегодня', NOW, TZ)).toBe('2026-12-02T21:00:00.000Z');
    expect(parseDateBound('вчера', NOW, TZ)).toBe('2026-12-01T21:00:00.000Z');
    expect(parseDateBound('2026-12-03T10:00:00+03:00', NOW, TZ)).toBe('2026-12-03T07:00:00.000Z');
    expect(parseDateBound('когда-нибудь', NOW, TZ)).toBeNull();
    expect(parseDateBound(undefined, NOW, TZ)).toBeNull();
  });

  it('names days the way people say them', () => {
    expect(relativeDay('2026-12-03T05:00:00Z', NOW, TZ)).toBe('сегодня');
    expect(relativeDay('2026-12-02T10:00:00Z', NOW, TZ)).toBe('вчера');
    expect(relativeDay('2026-11-29T10:00:00Z', NOW, TZ)).toBe('4 дня назад');
    expect(relativeDay('2026-11-20T10:00:00Z', NOW, TZ)).toBe('20 ноября');
    expect(relativeDay('2025-11-20T10:00:00Z', NOW, TZ)).toBe('20 ноября 2025');
  });
});

describe('memory of past chats', () => {
  let dir: string;
  let db: Db;
  let repos: Repos;
  let userId: string;
  let otherUserId: string;
  let now = NOW;
  const clock = (): Date => now;
  const chats: Record<string, ChatRow> = {};
  const embedder = new FakeEmbedder();
  let search: ChatSearch;

  const context = (chatId: string): ToolContext => ({
    userId,
    chatId,
    projectId: null,
    scope: { kind: 'all' },
    timezone: TZ,
    signal: new AbortController().signal,
  });

  function chatWith(key: string, title: string, when: string, turns: [string, string][], extra: { kind?: 'chat' | 'task'; projectId?: string } = {}): void {
    now = new Date(when);
    const chat = repos.chats.create({ userId, projectId: extra.projectId ?? null, title, kind: extra.kind ?? 'chat' });
    for (const [question, answer] of turns) {
      repos.messages.insert({ chatId: chat.id, userId, role: 'user', content: question });
      repos.messages.insert({ chatId: chat.id, userId, role: 'assistant', content: answer });
    }
    repos.chats.touch(chat.id);
    chats[key] = repos.chats.get(userId, chat.id)!;
  }

  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'fida-memory-'));
    db = new Db(path.join(dir, 'test.db'));
    repos = createRepos(db, clock);
    userId = repos.users.create({ email: 'a@example.com', name: 'Анна', passwordHash: 'x' }).id;
    otherUserId = repos.users.create({ email: 'b@example.com', name: 'Борис', passwordHash: 'x' }).id;
    const project = repos.projects.create(userId, { name: 'Диплом', description: '', instructions: '' });

    chatWith('vacation', 'Отпуск в Турции', '2026-11-20T10:00:00Z', [
      ['Хочу в отпуск в Турцию в мае, бюджет 300 тысяч', 'Для мая подойдут Анталья и Кемер: море уже тёплое, цены ниже, чем летом.'],
      ['А какой отель выбрать в Кемере?', 'Смотрите отели первой линии с кухней «всё включено».'],
    ]);
    chatWith('thesis', 'Глава про RAG', '2026-12-01T10:00:00Z', [
      ['Как устроен поиск в дипломе?', `${'Вводная часть про архитектуру приложения. '.repeat(70)}Гибридный ретривер объединяет BM25 и векторы методом RRF. ${'Заключение и выводы по главе. '.repeat(40)}`],
    ], { projectId: project.id });
    chatWith('borscht', 'Рецепт борща', '2026-12-02T10:00:00Z', [['Как сварить борщ со свёклой?', 'Свёклу тушат отдельно с уксусом, чтобы борщ остался красным.']]);
    chatWith('morning', 'Утренняя сводка', '2026-12-03T05:00:00Z', [['Собери курс тенге и главные новости', 'Курс тенге к рублю: 0,18. Главная новость — снижение ставки.']], { kind: 'task' });
    chatWith('current', 'Текущий', '2026-12-03T08:30:00Z', [['О чём мы говорили про отпуск?', '']]);
    now = NOW;
    const foreign = repos.chats.create({ userId: otherUserId, projectId: null, title: 'Чужой чат', kind: 'chat' });
    repos.messages.insert({ chatId: foreign.id, userId: otherUserId, role: 'user', content: 'Секретный отпуск на Бали' });
    chats.foreign = foreign;

    const indexer = new MessageIndexer(repos, embedder, silentLogger, { batchSize: 4 });
    indexer.backfill();
    await indexer.whenIdle();
    search = new ChatSearch(repos, embedder, silentLogger);
  });

  afterAll(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  describe('indexing', () => {
    it('backfills every non-empty message in batches and does not redo finished ones', async () => {
      const vectors = db.get<{ n: number }>('SELECT COUNT(DISTINCT message_id) AS n FROM message_vectors')!.n;
      const nonEmpty = db.get<{ n: number }>("SELECT COUNT(*) AS n FROM messages WHERE length(trim(content)) > 0")!.n;
      expect(vectors).toBe(nonEmpty);
      expect(embedder.calls).toBeGreaterThan(2);
      const calls = embedder.calls;
      const again = new MessageIndexer(repos, embedder, silentLogger, { batchSize: 4 });
      again.backfill();
      await again.whenIdle();
      expect(embedder.calls).toBe(calls);
    });

    it('splits long messages into several vectors', () => {
      const long = repos.messages.listByChat(chats.thesis!.id).find((message) => message.role === 'assistant')!;
      const parts = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM message_vectors WHERE message_id = ?', long.id)!.n;
      expect(parts).toBeGreaterThan(1);
    });

    it('indexes new messages of one chat and is a no-op without embeddings', async () => {
      const indexer = new MessageIndexer(repos, embedder, silentLogger);
      now = new Date('2026-12-02T11:00:00Z');
      const message = repos.messages.insert({ chatId: chats.borscht!.id, userId, role: 'user', content: 'А сколько варить говядину?' });
      now = NOW;
      indexer.indexChat(chats.borscht!.id);
      await indexer.whenIdle();
      expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM message_vectors WHERE message_id = ?', message.id)!.n).toBe(1);
      const none = new MessageIndexer(repos, null, silentLogger);
      none.backfill();
      none.indexChat(chats.borscht!.id);
      await expect(none.whenIdle()).resolves.toBeUndefined();
    });

    it('survives an embedding outage: one queued job per chat, a retry later, bad answers rejected', async () => {
      vi.useFakeTimers();
      try {
        now = new Date('2026-12-02T11:30:00Z');
        const message = repos.messages.insert({ chatId: chats.borscht!.id, userId, role: 'user', content: 'Сколько соли класть в борщ?' });
        now = NOW;
        let failing = true;
        let attempts = 0;
        const flaky = {
          model: embedder.model,
          embed: async (texts: readonly string[]) => {
            attempts += 1;
            if (failing) throw new Error('Connection error.');
            return embedder.embed(texts);
          },
        };
        const indexer = new MessageIndexer(repos, flaky, silentLogger);
        // during an outage each reply asks again: the same chat is queued only once
        indexer.indexChat(chats.borscht!.id);
        indexer.indexChat(chats.borscht!.id);
        indexer.indexChat(chats.borscht!.id);
        await indexer.whenIdle();
        expect(attempts).toBe(1);
        // the model is back: the delayed retry indexes what was missed, without a new reply
        failing = false;
        await vi.advanceTimersByTimeAsync(5 * 60_000);
        await indexer.whenIdle();
        expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM message_vectors WHERE message_id = ?', message.id)!.n).toBe(1);
        indexer.stop();

        // a provider that returns fewer vectors than texts is treated as a failure, nothing half-written
        const late = repos.messages.insert({ chatId: chats.borscht!.id, userId, role: 'user', content: 'А свёклу когда?' });
        const short = new MessageIndexer(repos, { model: embedder.model, embed: async () => [] }, silentLogger);
        short.indexChat(chats.borscht!.id);
        await short.whenIdle();
        short.stop();
        expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM message_vectors WHERE message_id = ?', late.id)!.n).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('hybrid search', () => {
    const options = { excludeChatId: null as string | null, after: null as string | null, before: null as string | null };

    it('finds the chat with the question and the answer around the hit, never the current chat', async () => {
      const results = await search.search(userId, 'отпуск в Турции', { ...options, excludeChatId: chats.current!.id });
      expect(results[0]).toMatchObject({ chatId: chats.vacation!.id, title: 'Отпуск в Турции', kind: 'chat' });
      expect(results[0]!.question).toContain('Турцию');
      expect(results[0]!.answer).toContain('Анталья');
      expect(results.map((result) => result.chatId)).not.toContain(chats.current!.id);
      expect(results.map((result) => result.chatId)).not.toContain(chats.foreign!.id);
    });

    it('returns one entry per chat and at most five chats', async () => {
      const results = await search.search(userId, 'отпуск отель Кемер борщ курс тенге диплом ретривер', options);
      expect(results.length).toBeLessThanOrEqual(5);
      expect(new Set(results.map((result) => result.chatId)).size).toBe(results.length);
    });

    it('includes scheduled-task chats and honours date bounds', async () => {
      const morning = await search.search(userId, 'курс тенге', options);
      expect(morning[0]).toMatchObject({ chatId: chats.morning!.id, kind: 'task' });
      const today = (await search.search(userId, 'курс тенге отпуск борщ', { ...options, after: '2026-12-02T21:00:00.000Z' })).map((result) => result.chatId);
      expect(today).toContain(chats.morning!.id);
      expect(today).not.toContain(chats.vacation!.id);
      expect(today).not.toContain(chats.borscht!.id);
      const old = await search.search(userId, 'отпуск борщ курс', { ...options, before: '2026-12-01T00:00:00.000Z' });
      expect(old.map((result) => result.chatId)).toEqual([chats.vacation!.id]);
    });

    it('ranks original chats above chats that only retold them', async () => {
      now = new Date('2026-12-03T08:00:00Z');
      const recap = repos.chats.create({ userId, projectId: null, title: 'Отпуск: что решили', kind: 'chat' });
      repos.messages.insert({ chatId: recap.id, userId, role: 'user', content: 'Что мы решили про отпуск в Турции? Отпуск, Турция, отпуск!' });
      repos.messages.insert({
        chatId: recap.id,
        userId,
        role: 'assistant',
        content: 'Мы обсуждали отпуск в Турции: Анталья и Кемер в мае, отпуск на море.',
        tools: [{ id: 't1', name: 'search_chats', status: 'done', label: 'Ищу в прошлых чатах: «отпуск»' }],
      });
      now = NOW;
      const results = await search.search(userId, 'отпуск Турция', { ...options, excludeChatId: chats.current!.id });
      const ids = results.map((result) => result.chatId);
      expect(ids.indexOf(chats.vacation!.id)).toBeLessThan(ids.indexOf(recap.id));
      expect(results.find((result) => result.chatId === recap.id)).toMatchObject({ recap: true });
      expect(results.find((result) => result.chatId === chats.vacation!.id)).toMatchObject({ recap: false });
      const [onlyOne] = await search.search(userId, 'отпуск Турция', { ...options, excludeChatId: chats.current!.id, chats: 1 });
      expect(onlyOne!.chatId).toBe(chats.vacation!.id);
      repos.chats.delete(userId, recap.id);
    });

    it('cuts long answers to the part around the hit', async () => {
      const [hit] = await search.search(userId, 'гибридный ретривер', options);
      expect(hit!.chatId).toBe(chats.thesis!.id);
      expect(hit!.answer).toContain('ретривер');
      expect((hit!.question ?? '').length + (hit!.answer ?? '').length).toBeLessThanOrEqual(1300);
    });

    it('falls back to keyword search when embeddings are missing or failing', async () => {
      const broken: Embedder = { model: 'fake-embed', embed: async () => Promise.reject(new Error('ollama is down')) };
      for (const fallback of [new ChatSearch(repos, null, silentLogger), new ChatSearch(repos, broken, silentLogger)]) {
        const results = await fallback.search(userId, 'Кемер', options);
        expect(results[0]!.chatId).toBe(chats.vacation!.id);
      }
    });
  });

  describe('chat tools', () => {
    it('search_chats cites chats with their id and the exchange', async () => {
      const tool = searchChatsTool(search, clock);
      expect(tool.label({ query: 'отпуск' }, context(chats.current!.id))).toBe('Ищу в прошлых чатах: «отпуск»');
      const outcome = await tool.run({ query: 'отпуск Турция' }, context(chats.current!.id));
      const first = outcome.cited![0]!;
      expect(first.source).toMatchObject({ type: 'chat', chatId: chats.vacation!.id, title: 'Отпуск в Турции' });
      expect(first.body).toContain(`chat_id: ${chats.vacation!.id}`);
      expect(first.body).toMatch(/Пользователь: .*Турцию/);
      expect(first.body).toContain('20 ноября');
      const empty = await tool.run({ query: 'квантовая хромодинамика', before: '2020-01-01' }, context(chats.current!.id));
      expect(empty.output).toMatch(/recent_chats/);
      // small models like to pass limit: 1 and then miss the original chat behind a recap
      const narrow = await tool.run({ query: 'отпуск борщ курс тенге', limit: 1 }, context(chats.current!.id));
      expect(narrow.cited!.length).toBeGreaterThanOrEqual(3);
    });

    it('recent_chats lists other chats, newest first, with project, size and first question', async () => {
      const tool = recentChatsTool(repos.chats, clock);
      expect(tool.label({}, context(chats.current!.id))).toBe('Смотрю недавние чаты');
      const all = (await tool.run({ limit: 50 }, context(chats.current!.id))).output!;
      expect(all).not.toContain('Текущий');
      expect(all.indexOf('Утренняя сводка')).toBeLessThan(all.indexOf('Рецепт борща'));
      expect(all.indexOf('Рецепт борща')).toBeLessThan(all.indexOf('Отпуск в Турции'));
      expect(all).toMatch(/Утренняя сводка.*задача/);
      expect(all).toMatch(/Глава про RAG[^\n]*проект «Диплом»/);
      expect(all).toMatch(/Отпуск в Турции[^\n]*сообщений: 4/);
      expect(all).toContain('Хочу в отпуск в Турцию');
      expect(all).toContain(`chat_id: ${chats.vacation!.id}`);
      expect(all).not.toContain('Чужой чат');
      const yesterday = (await tool.run({ after: 'вчера', before: 'сегодня' }, context(chats.current!.id))).output!;
      expect(yesterday).toContain('Рецепт борща');
      expect(yesterday).not.toContain('Отпуск в Турции');
      expect(yesterday).not.toContain('Утренняя сводка');
    });

    it('read_chat returns a dated transcript of the user’s own chat only', async () => {
      const tool = readChatTool(repos, clock);
      const args = { chat_id: chats.vacation!.id };
      expect(tool.label(args, context(chats.current!.id))).toBe('Читаю чат «Отпуск в Турции»');
      const outcome = await tool.run(args, context(chats.current!.id));
      const cited = outcome.cited![0]!;
      expect(cited.source).toMatchObject({ type: 'chat', chatId: chats.vacation!.id });
      expect(cited.body).toMatch(/20 нояб\. 2026.*Пользователь/);
      expect(cited.body).toContain('Смотрите отели первой линии');
      expect((await tool.run({ chat_id: chats.foreign!.id }, context(chats.current!.id))).output).toMatch(/не найден/);
      expect((await tool.run({ chat_id: chats.current!.id }, context(chats.current!.id))).output).toMatch(/текущий/);
      expect((await tool.run({ chat_id: 'Рецепт борща' }, context(chats.current!.id))).cited![0]!.source).toMatchObject({ chatId: chats.borscht!.id });
      // a topic word instead of an id: matched against titles only, never the current chat (whose text says «отпуск»),
      // and an original chat wins over a newer chat that only retold it
      const recap = repos.chats.create({ userId, projectId: null, title: 'Отпуск — что решили', kind: 'chat' });
      repos.messages.insert({ chatId: recap.id, userId, role: 'user', content: 'Что мы решили про отпуск?' });
      repos.messages.insert({ chatId: recap.id, userId, role: 'assistant', content: 'Анталья в мае.', tools: [{ id: 't', name: 'read_chat', status: 'done', label: 'Читаю чат' }] });
      expect((await tool.run({ chat_id: 'отпуск' }, context(chats.current!.id))).cited![0]!.source).toMatchObject({ chatId: chats.vacation!.id });
      repos.chats.delete(userId, recap.id);
      expect((await tool.run({ chat_id: 'квантовая физика' }, context(chats.current!.id))).output).toMatch(/не найден/);
    });

    it('read_chat shows a window around a message and stays under 8000 characters', async () => {
      now = NOW;
      const big = repos.chats.create({ userId, projectId: null, title: 'Длинный', kind: 'chat' });
      const ids = Array.from({ length: 30 }, (_, i) =>
        repos.messages.insert({ chatId: big.id, userId, role: i % 2 ? 'assistant' : 'user', content: `Сообщение ${i}. ${'текст '.repeat(300)}` }).id,
      );
      const tool = readChatTool(repos, clock);
      const around = (await tool.run({ chat_id: big.id, around_message_id: ids[10] }, context(chats.current!.id))).cited![0]!.body;
      expect(around.length).toBeLessThanOrEqual(8200);
      expect(around).toContain('Сообщение 10.');
      expect(around).not.toContain('Сообщение 29.');
      const latest = (await tool.run({ chat_id: big.id }, context(chats.current!.id))).cited![0]!.body;
      expect(latest).toContain('Сообщение 29.');
      expect(latest).not.toContain('Сообщение 0.');

      // Локальной модели с окном 4096 токенов отдаём меньше, но последнее сообщение всё равно видно
      const compact = readChatTool(repos, clock, 2500);
      const small = (await compact.run({ chat_id: big.id }, context(chats.current!.id))).cited![0]!.body;
      expect(small.length).toBeLessThanOrEqual(2700);
      expect(small).toContain('Сообщение 29.');
    });
  });

  describe('prompt', () => {
    const base: PromptInput = {
      appName: 'Fida',
      now: NOW,
      timezone: TZ,
      userName: 'Анна',
      memories: [],
      project: null,
      documentNames: ['Договор.pdf'],
      options: {},
      taskMode: false,
      canSchedule: true,
      canRemember: true,
      canGenerateImages: false,
      recentChats: [],
    };

    it('lists recent chats with relative dates and says how to recall past conversations', () => {
      const prompt = buildInstructions({
        ...base,
        recentChats: [
          { title: 'Рецепт борща', updatedAt: '2026-12-02T10:00:00Z', kind: 'chat' },
          { title: 'Утренняя сводка', updatedAt: '2026-12-03T05:00:00Z', kind: 'task' },
        ],
      });
      expect(prompt).toContain('## Прошлые чаты');
      expect(prompt).toContain('«Рецепт борща» — вчера');
      expect(prompt).toContain('«Утренняя сводка» (задача) — сегодня');
      expect(prompt).toMatch(/search_chats/);
      expect(prompt).toMatch(/recent_chats/);
      expect(prompt).toMatch(/read_chat/);
      expect(prompt).toMatch(/не помню/);
      expect(prompt).toMatch(/напомни/);
      expect(prompt).toMatch(/только названия/);
      expect(prompt).toMatch(/сначала вызови search_knowledge, а не search_chats/);
    });

    it('still explains chat memory when there are no other chats yet', () => {
      expect(buildInstructions(base)).toMatch(/## Прошлые чаты\nДругих чатов пока нет/);
    });
  });
});
