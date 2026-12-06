import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { StoredFile } from '../db/repositories/files';
import { AppError } from '../errors';
import { ok, parse, perUserLimit, readUpload } from '../http/common';
import { ATTACHMENT_MAX_BYTES, VIDEO_MAX_BYTES } from '../media/uploads';
import type { Services } from '../services';

const INLINE_PREFIXES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'audio/', 'video/', 'application/pdf'];

const downloadParams = z.object({ id: z.string().regex(/^[0-9a-f-]{36}$/i) });
const downloadQuery = z.object({ exp: z.coerce.number().int().positive(), sig: z.string().min(16).max(128) });

/** Only media and PDF are served inline; anything else (HTML, SVG, scripts) downloads as bytes. */
function safeContentType(mime: string): { type: string; inline: boolean } {
  const inline = INLINE_PREFIXES.some((prefix) => mime.startsWith(prefix));
  return inline ? { type: mime, inline } : { type: 'application/octet-stream', inline };
}

export function parseRange(header: string | undefined, size: number): { start: number; end: number } | null {
  const match = header ? /^bytes=(\d*)-(\d*)$/.exec(header.trim()) : null;
  if (!match || size === 0) return null;
  const [, rawStart = '', rawEnd = ''] = match;
  if (!rawStart && !rawEnd) return null;
  const start = rawStart ? Number(rawStart) : Math.max(size - Number(rawEnd), 0);
  const end = rawStart && rawEnd ? Math.min(Number(rawEnd), size - 1) : size - 1;
  return start <= end && start < size ? { start, end } : null;
}

function sendFile(services: Services, reply: FastifyReply, file: StoredFile, rangeHeader: string | undefined): FastifyReply {
  const { type, inline } = safeContentType(file.mime);
  const name = encodeURIComponent(file.name);
  reply
    .header('Content-Type', type)
    .header('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${name}`)
    .header('Cache-Control', 'private, max-age=86400')
    .header('X-Content-Type-Options', 'nosniff')
    .header('Content-Security-Policy', "default-src 'none'; sandbox")
    .header('Accept-Ranges', 'bytes');
  const range = parseRange(rangeHeader, file.size);
  if (!range) return reply.header('Content-Length', file.size).send(services.storage.stream(file.id));
  return reply
    .status(206)
    .header('Content-Range', `bytes ${range.start}-${range.end}/${file.size}`)
    .header('Content-Length', range.end - range.start + 1)
    .send(services.storage.stream(file.id, range));
}

/** Signed downloads: no session token, the HMAC signature in the URL is the permission. */
export function publicFileRoutes(app: FastifyInstance, services: Services): void {
  app.get('/files/:id', async (request, reply) => {
    const { id } = parse(downloadParams, request.params);
    const { exp, sig } = parse(downloadQuery, request.query);
    if (!services.signer.verify(id, exp, sig, services.clock())) {
      throw new AppError('forbidden', 'Ссылка недействительна или устарела');
    }
    const file = services.repos.files.byId(id);
    if (!file) throw new AppError('not_found', 'Файл не найден');
    return sendFile(services, reply, file, request.headers.range);
  });
}

export function fileRoutes(app: FastifyInstance, services: Services): void {
  app.post('/api/files', { config: perUserLimit(10) }, async (request, reply) => {
    const upload = await readUpload(request, ATTACHMENT_MAX_BYTES);
    const file = await services.uploads.saveAttachment(request.userId, upload);
    return reply.status(201).send(ok(services.serializer.attachment(file)));
  });

  app.post('/api/files/video', { config: perUserLimit(10) }, async (request, reply) => {
    const upload = await readUpload(request, VIDEO_MAX_BYTES);
    const file = await services.uploads.saveVideo(request.userId, upload);
    return reply.status(201).send(ok(services.serializer.attachment(file)));
  });
}
