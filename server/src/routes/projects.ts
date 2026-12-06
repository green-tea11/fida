import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { notFound } from '../errors';
import { done, idParams, ok, parse } from '../http/common';
import type { Services } from '../services';

const fields = {
  name: z.string().trim().min(1, 'Укажите название').max(120),
  description: z.string().trim().max(2000),
  instructions: z.string().trim().max(8000),
};
const createBody = z.object({
  name: fields.name,
  description: fields.description.default(''),
  instructions: fields.instructions.default(''),
});
const patchBody = z.object({
  name: fields.name.optional(),
  description: fields.description.optional(),
  instructions: fields.instructions.optional(),
});

export function projectRoutes(app: FastifyInstance, services: Services): void {
  const { repos, serializer, storage } = services;

  app.get('/api/projects', async (request) => ok(repos.projects.list(request.userId).map((row) => serializer.project(row))));

  app.post('/api/projects', async (request, reply) => {
    const body = parse(createBody, request.body);
    const project = repos.projects.create(request.userId, body);
    return reply.status(201).send(ok(serializer.project(project)));
  });

  app.get('/api/projects/:id', async (request) => {
    const { id } = parse(idParams, request.params);
    const project = repos.projects.get(request.userId, id);
    if (!project) throw notFound('Проект');
    return ok(serializer.project(project));
  });

  app.patch('/api/projects/:id', async (request) => {
    const { id } = parse(idParams, request.params);
    const project = repos.projects.update(request.userId, id, parse(patchBody, request.body));
    if (!project) throw notFound('Проект');
    return ok(serializer.project(project));
  });

  app.delete('/api/projects/:id', async (request) => {
    const { id } = parse(idParams, request.params);
    const fileIds = repos.documents
      .list(request.userId, { projectId: id })
      .filter((doc) => doc.project_id === id)
      .flatMap((doc) => (doc.file_id ? [doc.file_id] : []));
    if (!repos.projects.delete(request.userId, id)) throw notFound('Проект');
    for (const fileId of fileIds) repos.files.delete(fileId);
    await Promise.allSettled(fileIds.map((fileId) => storage.remove(fileId)));
    return done();
  });
}
