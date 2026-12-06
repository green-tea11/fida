import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auth, createTestApp, json, parseSse, register, type TestContext } from '../helpers/app';
import { call, text } from '../helpers/fakes';

describe('memory of past chats through the API', () => {
  let ctx: TestContext;
  let token: string;
  let pastChatId: string;

  const request = (method: 'GET' | 'POST', url: string, payload?: object) =>
    ctx.app.inject({ method, url, headers: auth(token), ...(payload ? { payload } : {}) });
  const newChat = async (title?: string): Promise<string> =>
    json<{ data: { id: string } }>(await request('POST', '/api/chats', title ? { title } : {})).data.id;
  const send = async (chatId: string, textValue: string) =>
    parseSse((await request('POST', `/api/chats/${chatId}/messages`, { text: textValue })).body);
  const toolOutput = (callId: string): string => {
    const item = ctx.provider.requests.flatMap((sent) => sent.items).find((entry) => entry.type === 'tool_result' && entry.callId === callId);
    return item?.type === 'tool_result' ? item.output : '';
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    ({ token } = await register(ctx.app));
    pastChatId = await newChat('Поездка в Стамбул');
    ctx.provider.enqueue(text('Лучше всего лететь в апреле: тепло и мало туристов. Возьмите Музейную карту.'));
    await send(pastChatId, 'Когда лучше поехать в Стамбул и что посмотреть?');
    await ctx.services.chatIndex.whenIdle();
  });
  afterAll(async () => {
    await ctx.close();
  });

  it('indexes a reply in the background and finds that chat from a new one', async () => {
    const vectors = ctx.services.db.get<{ n: number }>('SELECT COUNT(DISTINCT message_id) AS n FROM message_vectors')!.n;
    expect(vectors).toBe(2);
    const chatId = await newChat();
    ctx.provider.enqueue(call('search_chats', { query: 'Стамбул' }, 'sc1'), text('Мы обсуждали поездку в Стамбул [1].'));
    const events = await send(chatId, 'О чём мы говорили про Стамбул?');
    const first = ctx.provider.requests.at(-2)!;
    expect(first.instructions).toContain('## Прошлые чаты');
    expect(first.instructions).toContain('«Поездка в Стамбул» — сегодня');
    expect(first.tools.map((tool) => tool.name)).toEqual(expect.arrayContaining(['search_chats', 'recent_chats', 'read_chat']));
    expect(toolOutput('sc1')).toContain(`chat_id: ${pastChatId}`);
    expect(toolOutput('sc1')).toContain('Музейную карту');
    const tool = events.find((event) => event.event === 'tool')!.data as { label: string };
    expect(tool.label).toBe('Ищу в прошлых чатах: «Стамбул»');
    const sources = events.filter((event) => event.event === 'sources').at(-1)!.data as { sources: unknown[] };
    expect(sources.sources[0]).toMatchObject({ type: 'chat', chatId: pastChatId, title: 'Поездка в Стамбул' });
  });

  it('opens a past chat with read_chat and shows the chat title in the tool label', async () => {
    const chatId = await newChat();
    ctx.provider.enqueue(call('read_chat', { chat_id: pastChatId }, 'rc1'), text('Вот что было.'));
    const events = await send(chatId, 'Продолжим разговор про Стамбул');
    expect(toolOutput('rc1')).toContain('Когда лучше поехать в Стамбул');
    const labels = events.filter((event) => event.event === 'tool').map((event) => (event.data as { label: string }).label);
    expect(labels).toContain('Читаю чат «Поездка в Стамбул»');
  });

  it('lets a scheduled evening summary look through today’s chats', async () => {
    const task = json<{ data: { id: string } }>(
      await request('POST', '/api/tasks', { title: 'Итоги дня', prompt: 'Подведи итог того, что мы обсуждали за день', cron: '0 21 * * *', webSearch: false }),
    ).data;
    ctx.provider.enqueue(
      [...call('recent_chats', { after: 'today' }, 'rt1'), ...call('search_chats', { query: 'Стамбул', after: 'today' }, 'st1')],
      text('Сегодня обсуждали поездку в Стамбул.'),
    );
    expect((await request('POST', `/api/tasks/${task.id}/run`)).statusCode).toBe(202);
    await ctx.services.tasks.whenIdle();
    const run = ctx.provider.requests.at(-2)!;
    expect(run.tools.map((tool) => tool.name)).toEqual(expect.arrayContaining(['search_chats', 'recent_chats', 'read_chat']));
    expect(run.tools.map((tool) => tool.name)).not.toContain('schedule_task');
    expect(toolOutput('rt1')).toContain('Поездка в Стамбул');
    expect(toolOutput('st1')).toContain(`chat_id: ${pastChatId}`);
  });
});
