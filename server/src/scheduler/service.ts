import { Cron } from 'croner';
import type { Logger } from 'pino';
import type { ChatLocks } from '../agent/chat-locks';
import type { ChatTurnService } from '../agent/turn';
import type { TaskCreator } from '../agent/tools';
import type { Repos } from '../db/repositories';
import type { ChatRow } from '../db/repositories/chats';
import type { TaskInput, TaskRow, TaskRunRow } from '../db/repositories/tasks';
import { AppError, errorMessage, notFound, validation } from '../errors';
import { isValidTimezone, truncate, type Clock } from '../util/common';
import { validateCron } from './cron';

export const MAX_TASKS_PER_USER = 50;
export const TASK_TIMEOUT_MS = 10 * 60_000;

export interface TaskServiceDeps {
  repos: Repos;
  turns: () => ChatTurnService;
  clock: Clock;
  logger: Logger;
  /** Тот же замок, что у маршрутов чата: запуск не пересекается с ответом пользователю. */
  chatLocks: ChatLocks;
  /** Остановка сервера: прерывает идущие запуски. */
  signal?: AbortSignal;
}

/** Scheduled agent tasks: validation, cron jobs and background runs. */
export class TaskService implements TaskCreator {
  private readonly jobs = new Map<string, Cron>();
  private readonly running = new Set<string>();
  private inflight: Promise<void>[] = [];
  private started = false;

  constructor(private readonly deps: TaskServiceDeps) {}

  start(): void {
    this.started = true;
    for (const task of this.deps.repos.tasks.listEnabled()) this.schedule(task);
    this.deps.logger.info({ tasks: this.jobs.size }, 'Планировщик задач запущен');
  }

  stop(): void {
    this.started = false;
    for (const job of this.jobs.values()) job.stop();
    this.jobs.clear();
  }

  /** Resolves when all background runs started so far have finished. */
  async whenIdle(): Promise<void> {
    await Promise.allSettled(this.inflight);
  }

  create(userId: string, input: TaskInput): TaskRow {
    const { repos } = this.deps;
    if (repos.tasks.count(userId) >= MAX_TASKS_PER_USER) {
      throw validation(`Можно создать не больше ${MAX_TASKS_PER_USER} задач`);
    }
    const clean = this.validate(userId, input);
    const chat = repos.chats.create({ userId, projectId: clean.projectId, title: clean.title, kind: 'task' });
    const task = repos.tasks.create(userId, chat.id, clean);
    this.reschedule(task);
    return task;
  }

  update(userId: string, id: string, patch: Partial<TaskInput>): TaskRow {
    const { repos } = this.deps;
    const current = repos.tasks.get(userId, id);
    if (!current) throw notFound('Задача');
    const merged: TaskInput = {
      title: patch.title ?? current.title,
      prompt: patch.prompt ?? current.prompt,
      cron: patch.cron ?? current.cron,
      timezone: patch.timezone ?? current.timezone,
      enabled: patch.enabled ?? current.enabled === 1,
      webSearch: patch.webSearch ?? current.web_search === 1,
      projectId: patch.projectId === undefined ? current.project_id : patch.projectId,
    };
    const clean = this.validate(userId, merged);
    const updated = repos.tasks.update(userId, id, clean);
    if (!updated) throw notFound('Задача');
    if (updated.chat_id) repos.chats.update(userId, updated.chat_id, { projectId: clean.projectId });
    this.reschedule(updated);
    return updated;
  }

  delete(userId: string, id: string): boolean {
    this.unschedule(id);
    return this.deps.repos.tasks.delete(userId, id);
  }

  /** Starts a run immediately; the agent works in the background. */
  runNow(userId: string, id: string): TaskRunRow {
    const task = this.deps.repos.tasks.get(userId, id);
    if (!task) throw notFound('Задача');
    if (this.running.has(task.id)) throw new AppError('conflict', 'Задача уже выполняется');
    const { run, chat } = this.begin(task);
    this.track(this.complete(task, run, chat, 'manual'));
    return run;
  }

  private validate(userId: string, input: TaskInput): TaskInput {
    const title = input.title.trim();
    const prompt = input.prompt.trim();
    if (!title) throw validation('Укажите название задачи');
    if (!prompt) throw validation('Опишите, что должна делать задача');
    if (!isValidTimezone(input.timezone)) throw validation('Неизвестный часовой пояс');
    const check = validateCron(input.cron, input.timezone, this.deps.clock());
    if (!check.ok) throw validation(check.message);
    if (input.projectId && !this.deps.repos.projects.get(userId, input.projectId)) throw notFound('Проект');
    return { ...input, title: truncate(title, 120), prompt, cron: input.cron.trim().replace(/\s+/g, ' ') };
  }

  private reschedule(task: TaskRow): void {
    this.unschedule(task.id);
    if (task.enabled === 1 && this.started) this.schedule(task);
  }

  private schedule(task: TaskRow): void {
    try {
      const job = new Cron(
        task.cron,
        {
          timezone: task.timezone,
          protect: true,
          catch: (error) => this.deps.logger.error({ err: error, taskId: task.id }, 'Сбой задачи по расписанию'),
        },
        () => this.onTick(task.id),
      );
      this.jobs.set(task.id, job);
    } catch (error) {
      this.deps.logger.error({ err: error, taskId: task.id }, 'Не удалось запланировать задачу');
    }
  }

  private unschedule(id: string): void {
    this.jobs.get(id)?.stop();
    this.jobs.delete(id);
  }

  private async onTick(taskId: string): Promise<void> {
    const task = this.deps.repos.tasks.byId(taskId);
    if (!task || task.enabled !== 1 || this.running.has(task.id)) return;
    let started: { run: TaskRunRow; chat: ChatRow };
    try {
      started = this.begin(task);
    } catch (error) {
      if (error instanceof AppError && error.code === 'conflict') {
        this.recordSkipped(task, error.message);
        return;
      }
      throw error;
    }
    const done = this.complete(task, started.run, started.chat, 'schedule');
    this.track(done);
    await done;
  }

  private track(promise: Promise<void>): void {
    this.inflight = [...this.inflight, promise];
    promise
      .finally(() => {
        this.inflight = this.inflight.filter((item) => item !== promise);
      })
      .catch((error: unknown) => this.deps.logger.error({ err: error }, 'Сбой при завершении запуска задачи'));
  }

  /** Занимает задачу и её чат; при любой ошибке всё освобождается, иначе запуск завис бы до перезапуска. */
  private begin(task: TaskRow): { run: TaskRunRow; chat: ChatRow } {
    const { repos, chatLocks } = this.deps;
    this.running.add(task.id);
    let lockedChat: string | null = null;
    try {
      const chat = this.ensureChat(task);
      if (!chatLocks.tryAcquire(chat.id)) throw new AppError('conflict', 'В чате задачи сейчас идёт другой ответ');
      lockedChat = chat.id;
      const run = repos.tasks.createRun(task.id, task.user_id);
      repos.tasks.setLastRun(task.id, 'running', this.deps.clock());
      return { run, chat };
    } catch (error) {
      if (lockedChat) chatLocks.release(lockedChat);
      this.running.delete(task.id);
      throw error;
    }
  }

  /** Запуск по расписанию пропущен (чат занят): остаётся след в журнале запусков. */
  private recordSkipped(task: TaskRow, reason: string): void {
    const { repos, logger } = this.deps;
    try {
      const run = repos.tasks.createRun(task.id, task.user_id);
      repos.tasks.finishRun(run.id, { status: 'error', output: '', error: `Запуск пропущен: ${reason}`, messageId: null });
      repos.tasks.setLastRun(task.id, 'error', this.deps.clock());
    } catch (error) {
      logger.error({ err: error, taskId: task.id }, 'Не удалось записать пропущенный запуск');
    }
    logger.warn({ taskId: task.id, reason }, 'Запуск по расписанию пропущен');
  }

  private ensureChat(task: TaskRow): ChatRow {
    const { repos } = this.deps;
    const existing = task.chat_id ? repos.chats.get(task.user_id, task.chat_id) : undefined;
    if (existing) return existing;
    const chat = repos.chats.create({ userId: task.user_id, projectId: task.project_id, title: task.title, kind: 'task' });
    repos.tasks.setChat(task.id, chat.id);
    return chat;
  }

  private async complete(task: TaskRow, run: TaskRunRow, chat: ChatRow, trigger: 'schedule' | 'manual'): Promise<void> {
    const { repos, logger } = this.deps;
    const started = Date.now();
    // успешные запуски тоже видны в журнале: по нему проверяют, что расписание срабатывает
    logger.info({ taskId: task.id, runId: run.id, trigger }, 'Запуск задачи');
    try {
      repos.messages.insert({ chatId: chat.id, userId: task.user_id, role: 'user', content: task.prompt });
      const result = await this.deps.turns().run({
        userId: task.user_id,
        chat,
        options: {},
        timezone: task.timezone,
        taskMode: true,
        allowWeb: task.web_search === 1,
        signal: this.runSignal(),
        emit: () => undefined,
      });
      const ok = result.outcome === 'complete';
      repos.tasks.finishRun(run.id, {
        status: ok ? 'success' : 'error',
        output: result.message.content,
        error: ok ? null : (result.error ?? 'Задача прервана по таймауту'),
        messageId: result.message.id,
      });
      repos.tasks.setLastRun(task.id, ok ? 'success' : 'error', this.deps.clock());
      repos.chats.setUnread(chat.id, true);
      logger.info({ taskId: task.id, runId: run.id, trigger, status: ok ? 'success' : 'error', ms: Date.now() - started }, 'Задача выполнена');
    } catch (error) {
      logger.error({ err: error, taskId: task.id }, 'Задача завершилась с ошибкой');
      repos.tasks.finishRun(run.id, { status: 'error', output: '', error: errorMessage(error), messageId: null });
      repos.tasks.setLastRun(task.id, 'error', this.deps.clock());
    } finally {
      this.deps.chatLocks.release(chat.id);
      this.running.delete(task.id);
    }
  }

  private runSignal(): AbortSignal {
    const timeout = AbortSignal.timeout(TASK_TIMEOUT_MS);
    return this.deps.signal ? AbortSignal.any([timeout, this.deps.signal]) : timeout;
  }
}
