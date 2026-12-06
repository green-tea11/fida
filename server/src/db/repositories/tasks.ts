import type { Db } from '../database';
import { newId, toIso, type Clock } from '../../util/common';

export interface TaskRow {
  id: string;
  user_id: string;
  project_id: string | null;
  chat_id: string | null;
  title: string;
  prompt: string;
  cron: string;
  timezone: string;
  enabled: number;
  web_search: number;
  last_run_at: string | null;
  last_status: 'success' | 'error' | 'running' | null;
  created_at: string;
  updated_at: string;
  unread_runs: number;
}

export interface TaskRunRow {
  id: string;
  task_id: string;
  user_id: string;
  status: 'running' | 'success' | 'error';
  output: string;
  error: string | null;
  message_id: string | null;
  read: number;
  started_at: string;
  finished_at: string | null;
}

export interface TaskInput {
  title: string;
  prompt: string;
  cron: string;
  timezone: string;
  enabled: boolean;
  webSearch: boolean;
  projectId: string | null;
}

const SELECT = `
  SELECT t.*,
    (SELECT COUNT(*) FROM task_runs r WHERE r.task_id = t.id AND r.read = 0 AND r.status <> 'running') AS unread_runs
  FROM tasks t`;

export class TasksRepo {
  constructor(private readonly db: Db, private readonly clock: Clock) {}

  list(userId: string): TaskRow[] {
    return this.db.all<TaskRow>(`${SELECT} WHERE t.user_id = ? ORDER BY t.created_at DESC`, userId);
  }

  listEnabled(): TaskRow[] {
    return this.db.all<TaskRow>(`${SELECT} WHERE t.enabled = 1`);
  }

  get(userId: string, id: string): TaskRow | undefined {
    return this.db.get<TaskRow>(`${SELECT} WHERE t.user_id = ? AND t.id = ?`, userId, id);
  }

  byId(id: string): TaskRow | undefined {
    return this.db.get<TaskRow>(`${SELECT} WHERE t.id = ?`, id);
  }

  create(userId: string, chatId: string, input: TaskInput): TaskRow {
    const id = newId();
    const now = toIso(this.clock());
    this.db.run(
      `INSERT INTO tasks (id, user_id, project_id, chat_id, title, prompt, cron, timezone, enabled, web_search, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, userId, input.projectId, chatId, input.title, input.prompt, input.cron, input.timezone,
      Number(input.enabled), Number(input.webSearch), now, now,
    );
    return this.get(userId, id) as TaskRow;
  }

  update(userId: string, id: string, input: TaskInput): TaskRow | undefined {
    this.db.run(
      `UPDATE tasks SET project_id = ?, title = ?, prompt = ?, cron = ?, timezone = ?, enabled = ?, web_search = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`,
      input.projectId, input.title, input.prompt, input.cron, input.timezone,
      Number(input.enabled), Number(input.webSearch), toIso(this.clock()), id, userId,
    );
    return this.get(userId, id);
  }

  setChat(id: string, chatId: string): void {
    this.db.run('UPDATE tasks SET chat_id = ? WHERE id = ?', chatId, id);
  }

  setLastRun(id: string, status: 'success' | 'error' | 'running', at: Date): void {
    this.db.run('UPDATE tasks SET last_run_at = ?, last_status = ? WHERE id = ?', toIso(at), status, id);
  }

  delete(userId: string, id: string): boolean {
    return this.db.run('DELETE FROM tasks WHERE id = ? AND user_id = ?', id, userId).changes > 0;
  }

  count(userId: string): number {
    return this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM tasks WHERE user_id = ?', userId)?.n ?? 0;
  }

  createRun(taskId: string, userId: string): TaskRunRow {
    const id = newId();
    this.db.run(
      `INSERT INTO task_runs (id, task_id, user_id, status, started_at) VALUES (?, ?, ?, 'running', ?)`,
      id, taskId, userId, toIso(this.clock()),
    );
    return this.db.get<TaskRunRow>('SELECT * FROM task_runs WHERE id = ?', id) as TaskRunRow;
  }

  finishRun(id: string, result: { status: 'success' | 'error'; output: string; error: string | null; messageId: string | null }): TaskRunRow {
    this.db.run(
      'UPDATE task_runs SET status = ?, output = ?, error = ?, message_id = ?, finished_at = ? WHERE id = ?',
      result.status, result.output, result.error, result.messageId, toIso(this.clock()), id,
    );
    return this.db.get<TaskRunRow>('SELECT * FROM task_runs WHERE id = ?', id) as TaskRunRow;
  }

  runs(taskId: string, limit: number): TaskRunRow[] {
    return this.db.all<TaskRunRow>(
      'SELECT * FROM task_runs WHERE task_id = ? ORDER BY started_at DESC LIMIT ?', taskId, limit,
    );
  }

  markRead(taskId: string): void {
    this.db.run('UPDATE task_runs SET read = 1 WHERE task_id = ?', taskId);
  }

  /** Runs interrupted by a restart are closed as errors. */
  failStaleRuns(): void {
    this.db.run(
      "UPDATE task_runs SET status = 'error', error = 'Запуск прерван перезапуском сервера', finished_at = started_at WHERE status = 'running'",
    );
    this.db.run("UPDATE tasks SET last_status = 'error' WHERE last_status = 'running'");
  }

  unreadRunsTotal(userId: string): number {
    return this.db.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM task_runs WHERE user_id = ? AND read = 0 AND status <> 'running'", userId,
    )?.n ?? 0;
  }
}
