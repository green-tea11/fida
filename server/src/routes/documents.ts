import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { DocumentScope } from '../db/repositories/documents';
import { notFound, validation } from '../errors';
import { done, idParams, ok, parse, perUserLimit, readUpload } from '../http/common';
import { detectFormat } from '../rag/extract';
import type { Services } from '../services';
import { newId } from '../util/common';

export const DOCUMENT_MAX_BYTES = 50 * 1024 * 1024;
const UPLOAD_RATE_LIMIT = perUserLimit(10);
/** Every search embeds the query, which costs money or GPU time. */
const SEARCH_RATE_LIMIT = perUserLimit(30);

const listQuery = z.object({ projectId: z.string().max(64).optional() });
const uploadQuery = z.object({ projectId: z.string().max(64).optional() });
const searchBody = z.object({
  query: z.string().trim().min(1, 'Пустой запрос').max(1000),
  projectId: z.string().max(64).nullable().optional(),
  limit: z.number().int().min(1).max(20).default(8),
});

export function documentRoutes(app: FastifyInstance, services: Services): void {
  const { repos, serializer, storage } = services;

  const projectOrNull = (userId: string, raw: string | undefined | null): string | null => {
    const projectId = raw && raw !== 'none' ? raw : null;
    if (projectId && !repos.projects.get(userId, projectId)) throw notFound('Проект');
    return projectId;
  };

  app.get('/api/documents', async (request) => {
    const query = parse(listQuery, request.query);
    return ok(repos.documents.list(request.userId, query).map((row) => serializer.document(row)));
  });

  app.post('/api/documents', { config: UPLOAD_RATE_LIMIT }, async (request, reply) => {
    const upload = await readUpload(request, DOCUMENT_MAX_BYTES);
    if (!detectFormat(upload.name, upload.mime)) {
      throw validation('Этот формат не поддерживается. Подходят PDF, DOCX, TXT, MD, CSV, JSON и HTML');
    }
    const query = parse(uploadQuery, request.query);
    const projectId = projectOrNull(request.userId, upload.fields.projectId ?? query.projectId);
    const fileId = newId();
    await storage.write(fileId, upload.data);
    repos.files.insert({ id: fileId, userId: request.userId, kind: 'document', name: upload.name, mime: upload.mime, size: upload.data.length });
    const document = repos.documents.insert({
      userId: request.userId,
      projectId,
      fileId,
      name: upload.name,
      mime: upload.mime,
      size: upload.data.length,
    });
    if (projectId) repos.projects.touch(projectId);
    services.ingestor.enqueue(document, upload.data);
    return reply.status(201).send(ok(serializer.document(document)));
  });

  app.get('/api/documents/:id', async (request) => {
    const { id } = parse(idParams, request.params);
    const document = repos.documents.get(request.userId, id);
    if (!document) throw notFound('Документ');
    return ok({ ...serializer.document(document), preview: document.preview });
  });

  app.delete('/api/documents/:id', async (request) => {
    const { id } = parse(idParams, request.params);
    const document = repos.documents.delete(request.userId, id);
    if (!document) throw notFound('Документ');
    if (document.file_id) {
      repos.files.delete(document.file_id);
      await storage.remove(document.file_id).catch((error: unknown) => services.logger.warn({ err: error }, 'Файл документа не удалён'));
    }
    return done();
  });

  app.post('/api/search', { config: SEARCH_RATE_LIMIT }, async (request) => {
    const body = parse(searchBody, request.body);
    const projectId = projectOrNull(request.userId, body.projectId);
    const scope: DocumentScope = projectId ? { kind: 'project', projectId } : { kind: 'all' };
    const results = await services.search.search(request.userId, scope, body.query, body.limit);
    return ok({ results });
  });
}
