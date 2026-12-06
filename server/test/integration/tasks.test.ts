import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auth, createTestApp, json, parseSse, register, type TestContext } from '../helpers/app';
import { call, FakeProvider, text } from '../helpers/fakes';

interface TaskDto {
  id: string;
  chatId: string;
  scheduleLabel: string;
  nextRunAt: string | null;
  enabled: boolean;
  lastStatus: string | null;
  unreadRuns: number;
}

describe('scheduled tasks', () => {
  let ctx: TestContext;
  let token: string;

  beforeAll(async () => {
    ctx = await createTestApp({ provider: new FakeProvider() });
    ctx.services.tasks.start();
    ({ token } = await register(ctx.app));
  });
  afterAll(async () => {
    await ctx.close();
  });

  const request = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
    ctx.app.inject({ method, url, headers: auth(token), ...(payload ? { payload } : {}) });

  it('validates cron expressions and frequency', async () => {
    const bad = await request('POST', '/api/tasks', { title: 'X', prompt: 'Y', cron: 'every morning' });
    expect(bad.statusCode).toBe(400);
    const tooOften = await request('POST', '/api/tasks', { title: 'X', prompt: 'Y', cron: '*/5 * * * *' });
    expect(json(tooOften)).toMatchObject({ error: { code: 'validation', message: expect.stringContaining('15 минут') } });
    const badZone = await request('POST', '/api/tasks', { title: 'X', prompt: 'Y', cron: '0 9 * * *', timezone: 'Mars/Olympus' });
    expect(badZone.statusCode).toBe(400);
  });

  it('creates a task, runs it now and records a successful run', async () => {
    const created = await request('POST', '/api/tasks', { title: 'Утренняя сводка', prompt: 'Собери новости про тенге', cron: '0 9 * * *' });
    expect(created.statusCode).toBe(201);
    const task = json<{ data: TaskDto }>(created).data;
    expect(task.scheduleLabel).toBe('Каждый день в 09:00');
    expect(task.nextRunAt).not.toBeNull();
    expect(task.chatId).toBeTruthy();

    ctx.provider.enqueue(call('web_search', { query: 'тенге новости' }, 't1'), text('## Сводка\nТенге укрепился [1].'));
    const run = await request('POST', `/api/tasks/${task.id}/run`);
    expect(run.statusCode).toBe(202);
    expect(json<{ data: { status: string } }>(run).data.status).toBe('running');
    await ctx.services.tasks.whenIdle();

    const detail = json<{ data: { task: TaskDto; runs: { status: string; output: string; messageId: string }[] } }>(await request('GET', `/api/tasks/${task.id}`));
    expect(detail.data.task.lastStatus).toBe('success');
    expect(detail.data.task.unreadRuns).toBe(1);
    expect(detail.data.runs[0]).toMatchObject({ status: 'success', output: expect.stringContaining('Тенге укрепился') });

    const chats = json<{ data: { id: string; kind: string; unread: boolean }[] }>(await request('GET', '/api/chats'));
    expect(chats.data.find((chat) => chat.id === task.chatId)).toMatchObject({ kind: 'task', unread: true });

    const taskTurn = ctx.provider.requests.at(-1)!;
    expect(taskTurn.instructions).toContain('автоматический запуск');
    expect(taskTurn.tools.map((tool) => tool.name)).not.toContain('schedule_task');

    const me = json<{ data: { stats: { unreadTaskRuns: number; tasks: number } } }>(await request('GET', '/api/me'));
    expect(me.data.stats).toMatchObject({ unreadTaskRuns: 1, tasks: 1 });

    await request('GET', `/api/chats/${task.chatId}`);
    const afterRead = json<{ data: { task: TaskDto } }>(await request('GET', `/api/tasks/${task.id}`));
    expect(afterRead.data.task.unreadRuns).toBe(0);
  });

  it('updates, disables, marks read and deletes a task', async () => {
    const task = json<{ data: TaskDto }>(await request('POST', '/api/tasks', { title: 'Отчёт', prompt: 'Итоги недели', cron: '0 18 * * 5', webSearch: false })).data;
    expect(task.scheduleLabel).toBe('По пятницам в 18:00');
    const updated = json<{ data: TaskDto }>(await request('PATCH', `/api/tasks/${task.id}`, { cron: '30 8 * * 1-5', enabled: false }));
    expect(updated.data).toMatchObject({ scheduleLabel: 'По будням в 08:30', enabled: false, nextRunAt: null });
    const invalid = await request('PATCH', `/api/tasks/${task.id}`, { cron: '* * * * *' });
    expect(invalid.statusCode).toBe(400);
    expect(json(await request('POST', `/api/tasks/${task.id}/read`))).toEqual({ data: { ok: true } });
    const list = json<{ data: TaskDto[] }>(await request('GET', '/api/tasks'));
    expect(list.data.length).toBeGreaterThanOrEqual(1);
    expect(json(await request('DELETE', `/api/tasks/${task.id}`))).toEqual({ data: { ok: true } });
    expect((await request('GET', `/api/tasks/${task.id}`)).statusCode).toBe(404);
    expect((await request('POST', `/api/tasks/${task.id}/run`)).statusCode).toBe(404);
  });

  it('lets the agent schedule a task from a chat', async () => {
    const chat = json<{ data: { id: string } }>(await request('POST', '/api/chats', { title: 'План' })).data;
    ctx.provider.enqueue(
      call('schedule_task', { title: 'Курс доллара', prompt: 'Пришли курс доллара к тенге', cron: '0 10 * * *' }, 's1'),
      text('Готово, буду присылать каждый день в 10:00.'),
    );
    const events = parseSse((await request('POST', `/api/chats/${chat.id}/messages`, { text: 'Присылай мне курс доллара каждый день в 10' })).body);
    const tool = events.filter((event) => event.event === 'tool').at(-1)!.data;
    expect(tool).toMatchObject({ name: 'schedule_task', status: 'done' });
    const tasks = json<{ data: { title: string; timezone: string }[] }>(await request('GET', '/api/tasks'));
    expect(tasks.data.find((task) => task.title === 'Курс доллара')).toMatchObject({ timezone: 'Asia/Almaty' });
  });

  it('records a failed run when the model fails', async () => {
    const task = json<{ data: TaskDto }>(await request('POST', '/api/tasks', { title: 'Сбой', prompt: 'Сделай что-то', cron: '0 7 * * *' })).data;
    const original = ctx.provider.streamTurn.bind(ctx.provider);
    ctx.provider.streamTurn = async function* () {
      throw new Error('model offline');
    };
    try {
      await request('POST', `/api/tasks/${task.id}/run`);
      await ctx.services.tasks.whenIdle();
    } finally {
      ctx.provider.streamTurn = original;
    }
    const detail = json<{ data: { task: TaskDto; runs: { status: string; error: string }[] } }>(await request('GET', `/api/tasks/${task.id}`));
    expect(detail.data.task.lastStatus).toBe('error');
    expect(detail.data.runs[0]).toMatchObject({ status: 'error', error: expect.stringContaining('model offline') });
  });
});
