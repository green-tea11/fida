import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { auth, createTestApp, json, register, type TestContext } from '../helpers/app';
import { FakeProvider, text } from '../helpers/fakes';

interface TaskDto {
  id: string;
  chatId: string;
}

describe('scheduler reliability', () => {
  let ctx: TestContext;
  let token: string;

  beforeAll(async () => {
    ctx = await createTestApp({ provider: new FakeProvider() });
    ({ token } = await register(ctx.app));
  });
  afterAll(async () => {
    await ctx.close();
  });

  const request = (method: 'GET' | 'POST', url: string, payload?: object) =>
    ctx.app.inject({ method, url, headers: auth(token), ...(payload ? { payload } : {}) });
  const createTask = async (): Promise<TaskDto> =>
    json<{ data: TaskDto }>(await request('POST', '/api/tasks', { title: 'T', prompt: 'P', cron: '0 9 * * *' })).data;

  it('refuses a manual run while a user reply is streaming into the task chat', async () => {
    const task = await createTask();
    expect(ctx.services.chatLocks.tryAcquire(task.chatId)).toBe(true);
    const busy = await request('POST', `/api/tasks/${task.id}/run`);
    expect(busy.statusCode).toBe(409);
    ctx.services.chatLocks.release(task.chatId);

    ctx.provider.enqueue(text('ok'));
    expect((await request('POST', `/api/tasks/${task.id}/run`)).statusCode).toBe(202);
    await ctx.services.tasks.whenIdle();
    expect(ctx.services.chatLocks.isHeld(task.chatId)).toBe(false);
  });

  it('records a scheduled run as skipped when the chat is busy, without touching the chat', async () => {
    const task = await createTask();
    ctx.services.chatLocks.tryAcquire(task.chatId);
    await (ctx.services.tasks as unknown as { onTick(id: string): Promise<void> }).onTick(task.id);
    ctx.services.chatLocks.release(task.chatId);
    const detail = json<{ data: { runs: { status: string; error: string }[] } }>(await request('GET', `/api/tasks/${task.id}`));
    expect(detail.data.runs[0]).toMatchObject({ status: 'error', error: expect.stringContaining('пропущен') });
    const chat = json<{ data: { messages: unknown[] } }>(await request('GET', `/api/chats/${task.chatId}`));
    expect(chat.data.messages).toHaveLength(0);
  });

  it('does not leave the task marked as running when starting the run fails', async () => {
    const task = await createTask();
    const spy = vi.spyOn(ctx.services.repos.tasks, 'createRun').mockImplementationOnce(() => {
      throw new Error('db hiccup');
    });
    const failed = await request('POST', `/api/tasks/${task.id}/run`);
    expect(failed.statusCode).toBe(500);
    spy.mockRestore();
    expect(ctx.services.chatLocks.isHeld(task.chatId)).toBe(false);

    ctx.provider.enqueue(text('ok'));
    expect((await request('POST', `/api/tasks/${task.id}/run`)).statusCode).toBe(202);
    await ctx.services.tasks.whenIdle();
  });

  it('survives finishRun failing inside the error handler (no unhandled rejection)', async () => {
    const task = await createTask();
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    const spy = vi.spyOn(ctx.services.repos.tasks, 'finishRun').mockImplementation(() => {
      throw new Error('db gone');
    });
    ctx.provider.enqueue(text('ok'));
    await request('POST', `/api/tasks/${task.id}/run`);
    await ctx.services.tasks.whenIdle();
    await new Promise((resolve) => setTimeout(resolve, 20));
    spy.mockRestore();
    process.off('unhandledRejection', unhandled);
    expect(unhandled).not.toHaveBeenCalled();
    expect(ctx.services.chatLocks.isHeld(task.chatId)).toBe(false);
  });
});
