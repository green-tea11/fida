import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auth, createTestApp, json, parseSse, register, type TestContext } from '../helpers/app';
import { call, FakeProvider, text } from '../helpers/fakes';

describe('projects and chats', () => {
  let ctx: TestContext;
  let token: string;

  beforeAll(async () => {
    ctx = await createTestApp({ provider: new FakeProvider() });
    ({ token } = await register(ctx.app));
  });
  afterAll(async () => {
    await ctx.close();
  });

  const post = (url: string, payload: unknown = {}) => ctx.app.inject({ method: 'POST', url, headers: auth(token), payload: payload as object });

  it('creates, updates, lists and deletes projects', async () => {
    const created = await post('/api/projects', { name: 'Диплом', instructions: 'Отвечай как научный руководитель' });
    expect(created.statusCode).toBe(201);
    const project = json<{ data: { id: string; chatCount: number } }>(created).data;
    expect(project.chatCount).toBe(0);

    const patched = json<{ data: { description: string } }>(
      await ctx.app.inject({ method: 'PATCH', url: `/api/projects/${project.id}`, headers: auth(token), payload: { description: 'ВКР' } }),
    );
    expect(patched.data.description).toBe('ВКР');

    await post('/api/chats', { projectId: project.id, title: 'Глава 1' });
    const fetched = json<{ data: { chatCount: number } }>(await ctx.app.inject({ method: 'GET', url: `/api/projects/${project.id}`, headers: auth(token) }));
    expect(fetched.data.chatCount).toBe(1);

    const list = json<{ data: unknown[] }>(await ctx.app.inject({ method: 'GET', url: '/api/projects', headers: auth(token) }));
    expect(list.data).toHaveLength(1);

    const removed = await ctx.app.inject({ method: 'DELETE', url: `/api/projects/${project.id}`, headers: auth(token) });
    expect(json(removed)).toEqual({ data: { ok: true } });
    const chats = json<{ data: { projectId: string | null }[] }>(await ctx.app.inject({ method: 'GET', url: '/api/chats', headers: auth(token) }));
    expect(chats.data.some((chat) => chat.projectId === project.id)).toBe(false);
    const gone = await ctx.app.inject({ method: 'GET', url: `/api/projects/${project.id}`, headers: auth(token) });
    expect(gone.statusCode).toBe(404);
  });

  it('rejects chats in a foreign or missing project', async () => {
    const response = await post('/api/chats', { projectId: 'missing' });
    expect(response.statusCode).toBe(404);
  });

  it('streams a reply over SSE in contract order and names the chat', async () => {
    const chat = json<{ data: { id: string; title: string } }>(await post('/api/chats')).data;
    expect(chat.title).toBe('Новый чат');
    ctx.provider.enqueue(text('Привет! Чем помочь?'));

    const response = await post(`/api/chats/${chat.id}/messages`, { text: 'Привет' });
    expect(response.headers['content-type']).toContain('text/event-stream');
    const events = parseSse(response.body);
    const names = events.map((event) => event.event);
    expect(names[0]).toBe('user');
    expect(names[1]).toBe('start');
    expect(names).toContain('delta');
    expect(names).toContain('title');
    // «done» уходит сразу после сохранения ответа, название чата приходит следом
    expect(names.indexOf('done')).toBeLessThan(names.indexOf('title'));
    const done = events.find((event) => event.event === 'done')!.data as { message: { content: string; status: string; role: string } };
    expect(done.message).toMatchObject({ content: 'Привет! Чем помочь?', status: 'complete', role: 'assistant' });
    const title = events.find((event) => event.event === 'title')!.data;
    expect(title).toEqual({ chatId: chat.id, title: 'Тестовый чат' });

    const detail = json<{ data: { chat: { title: string; preview: string }; messages: { role: string }[] } }>(
      await ctx.app.inject({ method: 'GET', url: `/api/chats/${chat.id}`, headers: auth(token) }),
    );
    expect(detail.data.messages.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(detail.data.chat.title).toBe('Тестовый чат');
    expect(detail.data.chat.preview).toBe('Привет! Чем помочь?');
  });

  it('runs tools, remembers facts and reports sources', async () => {
    const chat = json<{ data: { id: string } }>(await post('/api/chats', { title: 'Инструменты' })).data;
    ctx.provider.enqueue(
      call('remember', { fact: 'Любит кофе без сахара' }, 'c1'),
      call('web_search', { query: 'курс тенге' }, 'c2'),
      text('Запомнил. Курс есть в источнике [1].'),
    );
    const events = parseSse((await post(`/api/chats/${chat.id}/messages`, { text: 'Я люблю кофе без сахара. И какой курс тенге?' })).body);
    const tools = events.filter((event) => event.event === 'tool').map((event) => event.data);
    expect(tools).toEqual([
      expect.objectContaining({ id: 'c1', name: 'remember', status: 'running' }),
      expect.objectContaining({ id: 'c1', name: 'remember', status: 'done' }),
      expect.objectContaining({ id: 'c2', name: 'web_search', status: 'running', label: 'Ищу в интернете: «курс тенге»' }),
      expect.objectContaining({ id: 'c2', name: 'web_search', status: 'done' }),
    ]);
    const sources = events.find((event) => event.event === 'sources')!.data as { sources: { type: string; url: string }[] };
    expect(sources.sources[0]).toMatchObject({ type: 'web', url: 'https://example.com/news' });
    const done = events.at(-1)!.data as { message: { tools: unknown[]; sources: unknown[] } };
    expect(done.message.tools).toHaveLength(2);
    expect(done.message.sources).toHaveLength(1);

    const memories = json<{ data: { text: string; sourceChatId: string }[] }>(await ctx.app.inject({ method: 'GET', url: '/api/memories', headers: auth(token) }));
    expect(memories.data[0]).toMatchObject({ text: 'Любит кофе без сахара', sourceChatId: chat.id });

    // The tool result reached the model with a numbered source.
    const toolTurn = ctx.provider.requests.at(-1)!;
    const result = toolTurn.items.find((item) => item.type === 'tool_result' && item.name === 'web_search');
    expect(result).toMatchObject({ output: expect.stringContaining('[1] Результат: курс тенге') });
  });

  it('searches past chats and reads web pages', async () => {
    const old = json<{ data: { id: string } }>(await post('/api/chats', { title: 'Старый разговор' })).data;
    ctx.provider.enqueue(text('Записал: встреча с научруком в четверг.'));
    await post(`/api/chats/${old.id}/messages`, { text: 'Напомни: встреча с научруком в четверг' });

    const chat = json<{ data: { id: string } }>(await post('/api/chats', { title: 'Новый разговор' })).data;
    ctx.provider.enqueue(
      call('search_chats', { query: 'научрук встреча' }, 'h1'),
      call('read_webpage', { url: 'https://example.com/rates' }, 'h2'),
      call('search_knowledge', { query: '', limit: 99 }, 'h3'),
      text('Встреча в четверг [1], курс на странице [2].'),
    );
    const events = parseSse((await post(`/api/chats/${chat.id}/messages`, { text: 'Когда у меня встреча? И какой курс на https://example.com/rates' })).body);
    const done = events.at(-1)!.data as { message: { sources: { type: string; chatId?: string; url?: string }[]; tools: { label: string }[] } };
    expect(done.message.sources[0]).toMatchObject({ type: 'chat', chatId: old.id });
    expect(done.message.sources.filter((source) => source.type === 'chat').length).toBeGreaterThanOrEqual(1);
    expect(done.message.sources.find((source) => source.type === 'web')).toMatchObject({ url: 'https://example.com/rates' });
    expect(done.message.tools.map((tool) => tool.label)).toEqual([
      'Ищу в прошлых чатах: «научрук встреча»',
      'Читаю страницу example.com',
      'Ищу в документах: «»',
    ]);
  });

  it('forces image generation and streams the attachment', async () => {
    const chat = json<{ data: { id: string } }>(await post('/api/chats', { title: 'Картинки' })).data;
    ctx.provider.enqueue(call('generate_image', { prompt: 'a red fox in snow', size: '1536x1024' }, 'img'), text('Вот лиса.'));
    const events = parseSse((await post(`/api/chats/${chat.id}/messages`, { text: 'Нарисуй лису', options: { image: true } })).body);
    const forced = ctx.provider.requests.at(-2)!;
    expect(forced.toolChoice).toEqual({ name: 'generate_image' });
    const attachment = events.find((event) => event.event === 'attachment')!.data as { attachment: { kind: string; generated: boolean; url: string; width: number } };
    expect(attachment.attachment).toMatchObject({ kind: 'image', generated: true, width: 1536 });
    const file = await ctx.app.inject({ method: 'GET', url: attachment.attachment.url });
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-type']).toBe('image/png');
    const done = events.at(-1)!.data as { message: { attachments: unknown[] } };
    expect(done.message.attachments).toHaveLength(1);
  });

  it('regenerates the last answer', async () => {
    const chat = json<{ data: { id: string } }>(await post('/api/chats', { title: 'Повтор' })).data;
    ctx.provider.enqueue(text('Первый ответ'));
    await post(`/api/chats/${chat.id}/messages`, { text: 'Скажи что-нибудь' });
    ctx.provider.enqueue(text('Второй ответ'));
    const events = parseSse((await post(`/api/chats/${chat.id}/regenerate`)).body);
    expect(events.map((event) => event.event)).not.toContain('user');
    const detail = json<{ data: { messages: { content: string }[] } }>(await ctx.app.inject({ method: 'GET', url: `/api/chats/${chat.id}`, headers: auth(token) }));
    expect(detail.data.messages.map((message) => message.content)).toEqual(['Скажи что-нибудь', 'Второй ответ']);
  });

  it('validates messages and attachments before streaming', async () => {
    const chat = json<{ data: { id: string } }>(await post('/api/chats', { title: 'Проверки' })).data;
    const empty = await post(`/api/chats/${chat.id}/messages`, { text: '   ' });
    expect(empty.statusCode).toBe(400);
    const foreign = await post(`/api/chats/${chat.id}/messages`, { text: 'x', attachmentIds: ['00000000-0000-0000-0000-000000000000'] });
    expect(foreign.statusCode).toBe(404);
    const noChat = await post('/api/chats/unknown/messages', { text: 'x' });
    expect(noChat.statusCode).toBe(404);
    const nothing = await post(`/api/chats/${chat.id}/regenerate`);
    expect(nothing.statusCode).toBe(400);
  });

  it('pins, renames, searches and deletes chats', async () => {
    const a = json<{ data: { id: string } }>(await post('/api/chats', { title: 'Рецепт борща' })).data;
    const b = json<{ data: { id: string } }>(await post('/api/chats', { title: 'Отпуск' })).data;
    const pinned = json<{ data: { pinned: boolean } }>(
      await ctx.app.inject({ method: 'PATCH', url: `/api/chats/${a.id}`, headers: auth(token), payload: { pinned: true, title: 'Борщ' } }),
    );
    expect(pinned.data.pinned).toBe(true);
    const list = json<{ data: { id: string }[] }>(await ctx.app.inject({ method: 'GET', url: '/api/chats?limit=50', headers: auth(token) }));
    expect(list.data[0]!.id).toBe(a.id);
    const found = json<{ data: { id: string }[] }>(await ctx.app.inject({ method: 'GET', url: `/api/chats?q=${encodeURIComponent('Отпуск')}`, headers: auth(token) }));
    expect(found.data.map((chat) => chat.id)).toEqual([b.id]);
    const outside = json<{ data: unknown[] }>(await ctx.app.inject({ method: 'GET', url: '/api/chats?projectId=none', headers: auth(token) }));
    expect(outside.data.length).toBeGreaterThan(1);
    await ctx.app.inject({ method: 'DELETE', url: `/api/chats/${b.id}`, headers: auth(token) });
    const missing = await ctx.app.inject({ method: 'DELETE', url: `/api/chats/${b.id}`, headers: auth(token) });
    expect(missing.statusCode).toBe(404);
  });

  it('reports a model error as an SSE error event and keeps the message', async () => {
    const failing = new FakeProvider();
    failing.streamTurn = async function* () {
      yield { type: 'text_delta', text: 'Начал' };
      throw new Error('connection refused');
    };
    const local = await createTestApp({ provider: failing });
    try {
      const user = await register(local.app);
      const chat = json<{ data: { id: string } }>(
        await local.app.inject({ method: 'POST', url: '/api/chats', headers: auth(user.token), payload: { title: 'Ошибка' } }),
      ).data;
      const response = await local.app.inject({ method: 'POST', url: `/api/chats/${chat.id}/messages`, headers: auth(user.token), payload: { text: 'Привет' } });
      const events = parseSse(response.body);
      expect(events.at(-1)).toMatchObject({ event: 'error', data: { message: expect.stringContaining('connection refused') } });
      const detail = json<{ data: { messages: { status: string; content: string }[] } }>(
        await local.app.inject({ method: 'GET', url: `/api/chats/${chat.id}`, headers: auth(user.token) }),
      );
      expect(detail.data.messages.at(-1)).toMatchObject({ status: 'error', content: 'Начал' });
    } finally {
      await local.close();
    }
  });

  it('answers 503 when no chat model is configured', async () => {
    const local = await createTestApp({ ai: { chat: null } });
    try {
      const user = await register(local.app);
      const chat = json<{ data: { id: string } }>(await local.app.inject({ method: 'POST', url: '/api/chats', headers: auth(user.token), payload: {} })).data;
      const response = await local.app.inject({ method: 'POST', url: `/api/chats/${chat.id}/messages`, headers: auth(user.token), payload: { text: 'Привет' } });
      expect(response.statusCode).toBe(503);
      expect(json(response)).toMatchObject({ error: { code: 'unavailable' } });
    } finally {
      await local.close();
    }
  });
});
