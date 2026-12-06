import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyBaseLogger, type FastifyError, type FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import { AppError } from './errors';
import { authenticate } from './http/common';
import { RedactedRequestLog } from './http/request-log';
import { accountRoutes, authRoutes } from './routes/auth';
import { chatRoutes } from './routes/chats';
import { documentRoutes } from './routes/documents';
import { fileRoutes, publicFileRoutes } from './routes/files';
import { memoryRoutes } from './routes/memories';
import { projectRoutes } from './routes/projects';
import { systemRoutes } from './routes/system';
import { serveWebApp } from './http/web';
import { taskRoutes } from './routes/tasks';
import { voiceRoutes } from './routes/voice';
import type { Services } from './services';

export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
/** Requests per minute from one address to any route without its own limit. */
export const GLOBAL_REQUESTS_PER_MINUTE = 1000;
/** @fastify/cors allows only GET, HEAD and POST by default; the client also uses PATCH and DELETE. */
export const CORS_METHODS = ['GET', 'HEAD', 'POST', 'PATCH', 'DELETE', 'OPTIONS'];

const LOCAL_DEV_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

/**
 * Which other origins may call the API from a browser. The built web app is served by this server
 * (same origin, no CORS needed); the Expo dev server on localhost is allowed for development, plus
 * any origins listed in CORS_ORIGINS. Native apps do not use CORS at all.
 */
export function corsOriginAllowed(origin: string | undefined, extra: readonly string[]): boolean {
  if (!origin) return false;
  return LOCAL_DEV_ORIGIN.test(origin) || extra.includes(origin);
}

function zodMessage(error: ZodError): string {
  const issue = error.issues[0];
  if (!issue) return 'Некорректные данные';
  const field = issue.path.join('.');
  return field ? `Поле «${field}»: ${issue.message}` : issue.message;
}

function toApiError(error: FastifyError | Error): AppError | null {
  if (error instanceof AppError) return error;
  if (error instanceof ZodError) return new AppError('validation', zodMessage(error));
  const status = (error as FastifyError).statusCode;
  if (status === 413) return new AppError('payload_too_large', 'Файл слишком большой');
  if (status === 429) return new AppError('rate_limited', 'Слишком много запросов, подождите минуту');
  if (status === 404) return new AppError('not_found', 'Не найдено');
  if (status !== undefined && status >= 400 && status < 500) return new AppError('validation', 'Некорректный запрос');
  return null;
}

/** Builds the HTTP application (no `listen`), so tests can drive it with `inject`. */
export async function buildApp(services: Services): Promise<FastifyInstance> {
  const app = Fastify({
    loggerInstance: services.logger as FastifyBaseLogger,
    bodyLimit: 2 * 1024 * 1024,
    // X-Forwarded-For is believed only from a reverse proxy on this machine; anyone else
    // connecting directly is identified by the socket address, so per-IP limits cannot be dodged.
    trustProxy: ['127.0.0.1', '::1'],
    logController: new RedactedRequestLog(),
  });

  // baseline hardening for every answer, API and page alike (routes may set stricter ones themselves)
  app.addHook('onSend', async (_request, reply, payload) => {
    if (!reply.hasHeader('X-Content-Type-Options')) void reply.header('X-Content-Type-Options', 'nosniff');
    if (!reply.hasHeader('X-Frame-Options')) void reply.header('X-Frame-Options', 'DENY');
    if (!reply.hasHeader('Referrer-Policy')) void reply.header('Referrer-Policy', 'no-referrer');
    return payload;
  });

  await app.register(cors, {
    // the page and the API share one address; other sites get no CORS answer (see corsOriginAllowed)
    origin: (origin, done) => done(null, corsOriginAllowed(origin, services.config.corsOrigins)),
    methods: CORS_METHODS,
    allowedHeaders: ['authorization', 'content-type', 'range'],
    exposedHeaders: ['content-range', 'content-length', 'content-disposition'],
    maxAge: 600,
  });
  await app.register(multipart, { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 10 } });
  await app.register(rateLimit, {
    // a floor for every address (e.g. floods of bad tokens); routes with their own limits keep them
    global: true,
    max: GLOBAL_REQUESTS_PER_MINUTE,
    timeWindow: '1 minute',
    errorResponseBuilder: () => new AppError('rate_limited', 'Слишком много запросов, подождите минуту'),
  });

  app.decorateRequest('userId', '');

  app.setErrorHandler((error: FastifyError, request, reply) => {
    const known = toApiError(error);
    if (known) return reply.status(known.status).send({ error: { code: known.code, message: known.message } });
    request.log.error({ err: error }, 'Необработанная ошибка');
    return reply.status(500).send({ error: { code: 'internal', message: 'Внутренняя ошибка сервера' } });
  });

  app.setNotFoundHandler((request, reply) => {
    // the built web app lives on the same address: its pages and files, not the API's misses
    if (serveWebApp(services.config.webDir, request, reply)) return reply;
    return reply.status(404).send({ error: { code: 'not_found', message: 'Такого адреса нет' } });
  });

  systemRoutes(app, services);
  publicFileRoutes(app, services);
  authRoutes(app, services);

  await app.register(async (scope) => {
    scope.addHook('onRequest', authenticate(services));
    accountRoutes(scope, services);
    projectRoutes(scope, services);
    chatRoutes(scope, services);
    fileRoutes(scope, services);
    documentRoutes(scope, services);
    memoryRoutes(scope, services);
    taskRoutes(scope, services);
    voiceRoutes(scope, services);
  });

  return app;
}
