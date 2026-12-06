import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auth, createTestApp, json, register, type TestContext } from '../helpers/app';

describe('auth and account', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => {
    await ctx.close();
  });

  it('serves health and public config without a token', async () => {
    const health = json(await ctx.app.inject({ method: 'GET', url: '/health' }));
    expect(health).toMatchObject({ ok: true, provider: 'ollama' });
    const config = json<{ data: { features: Record<string, boolean>; appName: string } }>(
      await ctx.app.inject({ method: 'GET', url: '/api/config' }),
    );
    expect(config.data.appName).toBe('Fida');
    expect(config.data.features).toMatchObject({ webSearch: true, imageGeneration: true, transcription: false, video: false });
  });

  it('allows PATCH and DELETE from the web client in CORS preflight', async () => {
    for (const [method, url] of [['PATCH', '/api/chats/abc'], ['DELETE', '/api/me']] as const) {
      const preflight = await ctx.app.inject({
        method: 'OPTIONS',
        url,
        headers: {
          origin: 'http://localhost:8081',
          'access-control-request-method': method,
          'access-control-request-headers': 'authorization,content-type',
        },
      });
      expect(preflight.statusCode).toBe(204);
      expect(preflight.headers['access-control-allow-origin']).toBe('http://localhost:8081');
      const methods = String(preflight.headers['access-control-allow-methods']).split(',').map((item) => item.trim());
      expect(methods).toEqual(expect.arrayContaining(['GET', 'POST', 'PATCH', 'DELETE']));
      const headers = String(preflight.headers['access-control-allow-headers']).toLowerCase();
      expect(headers).toContain('authorization');
      expect(headers).toContain('content-type');
    }
    const actual = await ctx.app.inject({ method: 'GET', url: '/api/config', headers: { origin: 'http://localhost:8081' } });
    expect(actual.headers['access-control-allow-origin']).toBe('http://localhost:8081');
  });

  it('registers, rejects duplicates and weak passwords', async () => {
    const payload = { name: 'Борис', email: 'Boris@Example.com', password: 'secret123' };
    const first = await ctx.app.inject({ method: 'POST', url: '/api/auth/register', payload });
    expect(first.statusCode).toBe(201);
    const body = json<{ data: { token: string; user: { email: string } } }>(first);
    expect(body.data.user.email).toBe('boris@example.com');
    expect(body.data.token.length).toBeGreaterThan(30);

    const duplicate = await ctx.app.inject({ method: 'POST', url: '/api/auth/register', payload: { ...payload, email: 'boris@example.com' } });
    expect(duplicate.statusCode).toBe(409);
    expect(json(duplicate)).toMatchObject({ error: { code: 'conflict' } });

    const weak = await ctx.app.inject({ method: 'POST', url: '/api/auth/register', payload: { ...payload, email: 'x@example.com', password: 'short' } });
    expect(weak.statusCode).toBe(400);
    expect(json(weak)).toMatchObject({ error: { code: 'validation' } });

    const badEmail = await ctx.app.inject({ method: 'POST', url: '/api/auth/register', payload: { ...payload, email: 'nope' } });
    expect(json(badEmail)).toMatchObject({ error: { code: 'validation' } });
  });

  it('logs in, reads and updates the profile, logs out', async () => {
    await ctx.app.inject({ method: 'POST', url: '/api/auth/register', payload: { name: 'Вера', email: 'vera@example.com', password: 'secret123' } });
    const wrong = await ctx.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'vera@example.com', password: 'wrong1234' } });
    expect(wrong.statusCode).toBe(401);

    const login = await ctx.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'VERA@example.com', password: 'secret123' } });
    expect(login.statusCode).toBe(200);
    const { token } = json<{ data: { token: string } }>(login).data;

    const me = json<{ data: { user: { name: string }; stats: Record<string, number> } }>(
      await ctx.app.inject({ method: 'GET', url: '/api/me', headers: auth(token) }),
    );
    expect(me.data.user.name).toBe('Вера');
    expect(me.data.stats).toEqual({ documents: 0, chunks: 0, memories: 0, chats: 0, tasks: 0, unreadTaskRuns: 0 });

    const patched = json<{ data: { user: { name: string } } }>(
      await ctx.app.inject({ method: 'PATCH', url: '/api/me', headers: auth(token), payload: { name: 'Вера П.' } }),
    );
    expect(patched.data.user.name).toBe('Вера П.');

    await ctx.app.inject({ method: 'POST', url: '/api/auth/logout', headers: auth(token) });
    const after = await ctx.app.inject({ method: 'GET', url: '/api/me', headers: auth(token) });
    expect(after.statusCode).toBe(401);
  });

  it('requires a token for protected routes and returns JSON 404 for unknown paths', async () => {
    const response = await ctx.app.inject({ method: 'GET', url: '/api/chats' });
    expect(response.statusCode).toBe(401);
    expect(json(response)).toMatchObject({ error: { code: 'unauthorized' } });
    const bogus = await ctx.app.inject({ method: 'GET', url: '/api/chats', headers: auth('not-a-token') });
    expect(bogus.statusCode).toBe(401);
    const missing = await ctx.app.inject({ method: 'GET', url: '/nope' });
    expect(json(missing)).toMatchObject({ error: { code: 'not_found' } });
  });

  it('deletes the account only with the right password', async () => {
    const { token } = await register(ctx.app, 'Удаляемый');
    await ctx.app.inject({ method: 'POST', url: '/api/chats', headers: auth(token), payload: {} });
    const denied = await ctx.app.inject({ method: 'DELETE', url: '/api/me', headers: auth(token), payload: { password: 'wrong1234' } });
    expect(denied.statusCode).toBe(403);
    const removed = await ctx.app.inject({ method: 'DELETE', url: '/api/me', headers: auth(token), payload: { password: 'secret123' } });
    expect(json(removed)).toEqual({ data: { ok: true } });
    const after = await ctx.app.inject({ method: 'GET', url: '/api/me', headers: auth(token) });
    expect(after.statusCode).toBe(401);
  });

  it('rate-limits login attempts', async () => {
    const attempts = await Promise.all(
      Array.from({ length: 12 }, () =>
        ctx.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'ghost@example.com', password: 'x' }, remoteAddress: '10.9.9.9' }),
      ),
    );
    const limited = attempts.filter((response) => response.statusCode === 429);
    expect(limited.length).toBeGreaterThan(0);
    expect(json(limited[0]!)).toMatchObject({ error: { code: 'rate_limited' } });
  });
});
