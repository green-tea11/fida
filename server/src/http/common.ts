import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { bearerToken, hashToken } from '../auth/tokens';
import { AppError, unauthorized, validation } from '../errors';
import type { Services } from '../services';

declare module 'fastify' {
  interface FastifyRequest {
    userId: string;
  }
}

export interface ApiData<T> {
  data: T;
}

export const ok = <T>(data: T): ApiData<T> => ({ data });
export const done = (): ApiData<{ ok: true }> => ok({ ok: true });

/** Validates input with a zod schema; a ZodError becomes a 400 `validation` response. */
export function parse<S extends z.ZodType>(schema: S, value: unknown): z.infer<S> {
  return schema.parse(value ?? {});
}

export const idParams = z.object({ id: z.string().min(1).max(64) });

export interface RateLimitConfig {
  rateLimit: { max: number; timeWindow: string; keyGenerator: (request: FastifyRequest) => string };
}

/**
 * Route config for @fastify/rate-limit counted per account (each route has its own counter).
 * Falls back to the token, then the IP, if the limit is checked before authentication.
 */
export function perUserLimit(max: number, timeWindow = '1 minute'): RateLimitConfig {
  const keyGenerator = (request: FastifyRequest): string =>
    request.userId ? `user:${request.userId}` : String(request.headers.authorization ?? request.ip);
  return { rateLimit: { max, timeWindow, keyGenerator } };
}

export function authenticate(services: Services): (request: FastifyRequest) => Promise<void> {
  return async (request) => {
    const token = bearerToken(request.headers.authorization);
    if (!token) throw unauthorized();
    const userId = services.repos.sessions.findUserId(hashToken(token), services.clock());
    if (!userId) throw new AppError('unauthorized', 'Сессия истекла, войдите снова');
    request.userId = userId;
  };
}

export interface Upload {
  data: Buffer;
  name: string;
  mime: string;
  fields: Record<string, string>;
}

function fieldValues(fields: Record<string, unknown>): Record<string, string> {
  const entries = Object.entries(fields).flatMap(([key, field]) => {
    const value = (field as { value?: unknown } | undefined)?.value;
    return typeof value === 'string' ? [[key, value] as const] : [];
  });
  return Object.fromEntries(entries);
}

/** Reads the single multipart `file` part into memory, enforcing a size limit. */
export async function readUpload(request: FastifyRequest, maxBytes: number): Promise<Upload> {
  if (!request.isMultipart()) throw validation('Ожидается multipart/form-data с полем file');
  const part = await request.file({ limits: { fileSize: maxBytes } });
  if (!part) throw validation('Файл не передан');
  const data = await part.toBuffer();
  if (data.length === 0) throw validation('Файл пустой');
  return {
    data,
    name: (part.filename || 'file').replace(/[\r\n]/g, ' ').slice(0, 200),
    mime: (part.mimetype || 'application/octet-stream').toLowerCase(),
    fields: fieldValues(part.fields as Record<string, unknown>),
  };
}
