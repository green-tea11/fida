import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { LoginGuard } from '../auth/login-guard';
import { hashPassword, passwordProblem, verifyLogin, verifyPassword } from '../auth/password';
import { bearerToken, generateToken, hashToken, SESSION_DAYS } from '../auth/tokens';
import { AppError, validation } from '../errors';
import { done, ok, parse } from '../http/common';
import type { Services } from '../services';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Per client IP (behind the local reverse proxy: the forwarded address). */
const AUTH_RATE_LIMIT = { rateLimit: { max: 10, timeWindow: '1 minute' } };
const TOO_MANY_LOGINS = 'Слишком много неудачных попыток входа в этот аккаунт. Попробуйте через 15 минут.';

/** Registration is open when the owner allows it, and always for the very first account of a new server. */
export function registrationOpen(services: Pick<Services, 'config' | 'repos'>): boolean {
  return services.config.allowRegistration || services.repos.users.isEmpty();
}

const email = z.string().trim().toLowerCase().email('Некорректный email').max(200);
const registerBody = z.object({
  name: z.string().trim().min(1, 'Укажите имя').max(80),
  email,
  password: z.string().max(200),
});
const loginBody = z.object({ email, password: z.string().min(1, 'Введите пароль').max(200) });
const patchBody = z.object({ name: z.string().trim().min(1, 'Укажите имя').max(80) });
const deleteBody = z.object({ password: z.string().min(1, 'Введите пароль').max(200) });

function issueSession(services: Services, userId: string): string {
  const token = generateToken();
  const now = services.clock();
  services.repos.sessions.create(hashToken(token), userId, now, new Date(now.getTime() + SESSION_DAYS * DAY_MS));
  return token;
}

export function authRoutes(app: FastifyInstance, services: Services): void {
  const { repos, serializer } = services;

  app.post('/api/auth/register', { config: AUTH_RATE_LIMIT }, async (request, reply) => {
    if (!registrationOpen(services)) {
      throw new AppError('forbidden', 'Регистрация на этом сервере закрыта. Обратитесь к владельцу сервера.');
    }
    const body = parse(registerBody, request.body);
    const problem = passwordProblem(body.password);
    if (problem) throw validation(problem);
    // A 409 does reveal that the email is registered. Accepted on purpose: this is a home server
    // with a handful of accounts, the client needs a clear message, and the endpoint is rate-limited
    // (and can be closed with ALLOW_REGISTRATION=false). Login itself never reveals accounts.
    if (repos.users.findByEmail(body.email)) throw new AppError('conflict', 'Этот email уже зарегистрирован');
    const user = repos.users.create({ email: body.email, name: body.name, passwordHash: await hashPassword(body.password) });
    const token = issueSession(services, user.id);
    return reply.status(201).send(ok({ token, user: serializer.user(user) }));
  });

  const guard = new LoginGuard(services.clock);

  app.post('/api/auth/login', { config: AUTH_RATE_LIMIT }, async (request) => {
    const body = parse(loginBody, request.body);
    if (guard.blocked(body.email, request.ip)) throw new AppError('rate_limited', TOO_MANY_LOGINS);
    const user = repos.users.findByEmail(body.email);
    const valid = await verifyLogin(user?.password_hash, body.password);
    if (!user || !valid) {
      guard.failed(body.email, request.ip);
      throw new AppError('unauthorized', 'Неверный email или пароль');
    }
    guard.succeeded(body.email, request.ip);
    return ok({ token: issueSession(services, user.id), user: serializer.user(user) });
  });

  app.post('/api/auth/logout', async (request) => {
    const token = bearerToken(request.headers.authorization);
    if (token) repos.sessions.delete(hashToken(token));
    return done();
  });
}

/** Routes under authentication: profile, stats, account deletion. */
export function accountRoutes(app: FastifyInstance, services: Services): void {
  const { repos, serializer, storage } = services;

  app.get('/api/me', async (request) => {
    const user = repos.users.findById(request.userId);
    if (!user) throw new AppError('unauthorized', 'Аккаунт не найден');
    const docs = repos.documents.stats(request.userId);
    return ok({
      user: serializer.user(user),
      stats: {
        documents: docs.documents,
        chunks: docs.chunks,
        memories: repos.memories.count(request.userId),
        chats: repos.chats.count(request.userId),
        tasks: repos.tasks.count(request.userId),
        unreadTaskRuns: repos.tasks.unreadRunsTotal(request.userId),
      },
    });
  });

  app.patch('/api/me', async (request) => {
    const body = parse(patchBody, request.body);
    const user = repos.users.updateName(request.userId, body.name);
    if (!user) throw new AppError('unauthorized', 'Аккаунт не найден');
    return ok({ user: serializer.user(user) });
  });

  app.delete('/api/me', { config: AUTH_RATE_LIMIT }, async (request) => {
    const body = parse(deleteBody, request.body);
    const user = repos.users.findById(request.userId);
    if (!user || !(await verifyPassword(body.password, user.password_hash))) {
      throw new AppError('forbidden', 'Неверный пароль');
    }
    for (const task of repos.tasks.list(user.id)) services.tasks.delete(user.id, task.id);
    const fileIds = repos.files.idsForUser(user.id);
    repos.users.delete(user.id);
    await Promise.allSettled(fileIds.map((id) => storage.remove(id)));
    return done();
  });
}
