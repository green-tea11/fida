import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { notFound } from '../errors';
import { done, idParams, ok, parse, perUserLimit } from '../http/common';
import type { Services } from '../services';

const RUNS_SHOWN = 20;

const fields = {
  title: z.string().trim().min(1, 'Укажите название').max(120),
  prompt: z.string().trim().min(1, 'Опишите задачу').max(8000),
  cron: z.string().trim().min(9).max(120),
  timezone: z.string().trim().min(1).max(64),
  enabled: z.boolean(),
  webSearch: z.boolean(),
  projectId: z.string().max(64).nullable(),
};
const createBody = z.object({
  title: fields.title,
  prompt: fields.prompt,
  cron: fields.cron,
  timezone: fields.timezone.optional(),
  enabled: fields.enabled.default(true),
  webSearch: fields.webSearch.default(true),
  projectId: fields.projectId.default(null),
});
const patchBody = z.object({
  title: fields.title.optional(),
  prompt: fields.prompt.optional(),
  cron: fields.cron.optional(),
  timezone: fields.timezone.optional(),
  enabled: fields.enabled.optional(),
  webSearch: fields.webSearch.optional(),
  projectId: fields.projectId.optional(),
});

/** Drops keys whose value is undefined so they do not overwrite stored fields. */
function defined<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as Partial<T>;
}

export function taskRoutes(app: FastifyInstance, services: Services): void {
  const { repos, serializer } = services;

  app.get('/api/tasks', async (request) => ok(repos.tasks.list(request.userId).map((row) => serializer.task(row))));

  app.post('/api/tasks', async (request, reply) => {
    const body = parse(createBody, request.body);
    const task = services.tasks.create(request.userId, {
      ...body,
      timezone: body.timezone ?? services.config.defaultTimezone,
    });
    return reply.status(201).send(ok(serializer.task(task)));
  });

  app.get('/api/tasks/:id', async (request) => {
    const { id } = parse(idParams, request.params);
    const task = repos.tasks.get(request.userId, id);
    if (!task) throw notFound('Задача');
    return ok({ task: serializer.task(task), runs: repos.tasks.runs(task.id, RUNS_SHOWN).map((run) => serializer.taskRun(run)) });
  });

  app.patch('/api/tasks/:id', async (request) => {
    const { id } = parse(idParams, request.params);
    const patch = defined(parse(patchBody, request.body));
    return ok(serializer.task(services.tasks.update(request.userId, id, patch)));
  });

  app.delete('/api/tasks/:id', async (request) => {
    const { id } = parse(idParams, request.params);
    if (!services.tasks.delete(request.userId, id)) throw notFound('Задача');
    return done();
  });

  // a manual run is a full agent turn with web access
  app.post('/api/tasks/:id/run', { config: perUserLimit(5) }, async (request, reply) => {
    const { id } = parse(idParams, request.params);
    const run = services.tasks.runNow(request.userId, id);
    return reply.status(202).send(ok(serializer.taskRun(run)));
  });

  app.post('/api/tasks/:id/read', async (request) => {
    const { id } = parse(idParams, request.params);
    const task = repos.tasks.get(request.userId, id);
    if (!task) throw notFound('Задача');
    repos.tasks.markRead(task.id);
    if (task.chat_id) repos.chats.setUnread(task.chat_id, false);
    return done();
  });
}
