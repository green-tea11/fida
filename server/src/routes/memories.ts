import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { MEMORY_LIMIT } from '../db/repositories/memories';
import { AppError, notFound } from '../errors';
import { done, idParams, ok, parse } from '../http/common';
import type { Services } from '../services';

const createBody = z.object({ text: z.string().trim().min(1, 'Пустой текст').max(500) });

export function memoryRoutes(app: FastifyInstance, services: Services): void {
  const { repos, serializer } = services;

  app.get('/api/memories', async (request) => ok(repos.memories.list(request.userId).map((row) => serializer.memory(row))));

  app.post('/api/memories', async (request, reply) => {
    const body = parse(createBody, request.body);
    const result = repos.memories.add(request.userId, body.text, null);
    if (result.kind === 'full') {
      throw new AppError('conflict', `Память заполнена: можно хранить не больше ${MEMORY_LIMIT} фактов. Удалите ненужные.`);
    }
    return reply.status(201).send(ok(serializer.memory(result.row)));
  });

  app.delete('/api/memories/:id', async (request) => {
    const { id } = parse(idParams, request.params);
    if (!repos.memories.delete(request.userId, id)) throw notFound('Факт');
    return done();
  });
}
