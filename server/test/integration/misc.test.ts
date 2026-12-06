import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config';
import { loadSigningSecret } from '../../src/services';
import { auth, createTestApp, json, multipart, register, type TestContext } from '../helpers/app';
import { fakeAudio, FakeProvider } from '../helpers/fakes';

describe('memories, voice and isolation', () => {
  let ctx: TestContext;
  let alice: string;
  let bob: string;

  beforeAll(async () => {
    ctx = await createTestApp({ provider: new FakeProvider(), ai: { audio: fakeAudio } });
    alice = (await register(ctx.app, 'Алиса')).token;
    bob = (await register(ctx.app, 'Боб')).token;
  });
  afterAll(async () => {
    await ctx.close();
  });

  it('adds, dedupes, lists and deletes memories', async () => {
    const first = await ctx.app.inject({ method: 'POST', url: '/api/memories', headers: auth(alice), payload: { text: 'Живёт в Алматы' } });
    expect(first.statusCode).toBe(201);
    const again = await ctx.app.inject({ method: 'POST', url: '/api/memories', headers: auth(alice), payload: { text: 'живёт  в алматы' } });
    expect(json<{ data: { id: string } }>(again).data.id).toBe(json<{ data: { id: string } }>(first).data.id);
    const list = json<{ data: unknown[] }>(await ctx.app.inject({ method: 'GET', url: '/api/memories', headers: auth(alice) }));
    expect(list.data).toHaveLength(1);
    const id = json<{ data: { id: string } }>(first).data.id;
    expect((await ctx.app.inject({ method: 'DELETE', url: `/api/memories/${id}`, headers: auth(bob) })).statusCode).toBe(404);
    expect(json(await ctx.app.inject({ method: 'DELETE', url: `/api/memories/${id}`, headers: auth(alice) }))).toEqual({ data: { ok: true } });
  });

  it('transcribes audio and synthesizes speech', async () => {
    const body = multipart({ name: 'voice.m4a', mime: 'audio/m4a', data: Buffer.from('fake-audio') });
    const transcribed = await ctx.app.inject({ method: 'POST', url: '/api/voice/transcribe', headers: { ...auth(alice), ...body.headers }, payload: body.payload });
    expect(json(transcribed)).toEqual({ data: { text: 'Расшифрованный текст' } });

    const wrong = multipart({ name: 'doc.pdf', mime: 'application/pdf', data: Buffer.from('x') });
    const rejected = await ctx.app.inject({ method: 'POST', url: '/api/voice/transcribe', headers: { ...auth(alice), ...wrong.headers }, payload: wrong.payload });
    expect(rejected.statusCode).toBe(400);

    const speech = await ctx.app.inject({ method: 'POST', url: '/api/voice/speak', headers: auth(alice), payload: { text: 'Привет' } });
    expect(speech.headers['content-type']).toBe('audio/mpeg');
    const tooLong = await ctx.app.inject({ method: 'POST', url: '/api/voice/speak', headers: auth(alice), payload: { text: 'a'.repeat(4001) } });
    expect(tooLong.statusCode).toBe(400);

    const audioAttachment = multipart({ name: 'note.mp3', mime: 'audio/mpeg', data: Buffer.from('fake') });
    const file = await ctx.app.inject({ method: 'POST', url: '/api/files', headers: { ...auth(alice), ...audioAttachment.headers }, payload: audioAttachment.payload });
    expect(json<{ data: { kind: string; transcript: string } }>(file).data).toMatchObject({ kind: 'audio', transcript: 'Расшифрованный текст' });
  });

  it('answers 503 for voice when audio is not configured', async () => {
    const local = await createTestApp({ ai: { audio: null } });
    try {
      const { token } = await register(local.app);
      const speech = await local.app.inject({ method: 'POST', url: '/api/voice/speak', headers: auth(token), payload: { text: 'Привет' } });
      expect(speech.statusCode).toBe(503);
      const body = multipart({ name: 'v.m4a', mime: 'audio/m4a', data: Buffer.from('x') });
      const transcribe = await local.app.inject({ method: 'POST', url: '/api/voice/transcribe', headers: { ...auth(token), ...body.headers }, payload: body.payload });
      expect(transcribe.statusCode).toBe(503);
    } finally {
      await local.close();
    }
  });

  it('maps malformed and oversized requests to contract errors', async () => {
    const malformed = await ctx.app.inject({
      method: 'POST',
      url: '/api/memories',
      headers: { ...auth(alice), 'content-type': 'application/json' },
      payload: '{"text": ',
    });
    expect(malformed.statusCode).toBe(400);
    expect(json(malformed)).toMatchObject({ error: { code: 'validation' } });
    const huge = await ctx.app.inject({ method: 'POST', url: '/api/memories', headers: auth(alice), payload: { text: 'я'.repeat(1_200_000) } });
    expect(huge.statusCode).toBe(413);
    expect(json(huge)).toMatchObject({ error: { code: 'payload_too_large' } });
  });

  it('generates and reuses the file signing secret when none is configured', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'fida-secret-'));
    try {
      const config = loadConfig({ DATA_DIR: dir });
      const first = loadSigningSecret(config);
      expect(first).toMatch(/^[0-9a-f]{64}$/);
      expect(readFileSync(path.join(dir, 'secret.key'), 'utf8')).toBe(first);
      expect(loadSigningSecret(config)).toBe(first);
      expect(loadSigningSecret(loadConfig({ DATA_DIR: dir, FILE_SIGNING_SECRET: 'configured-secret-123' }))).toBe('configured-secret-123');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("never exposes one user's data to another", async () => {
    const chat = json<{ data: { id: string } }>(await ctx.app.inject({ method: 'POST', url: '/api/chats', headers: auth(alice), payload: { title: 'Секрет' } })).data;
    const project = json<{ data: { id: string } }>(await ctx.app.inject({ method: 'POST', url: '/api/projects', headers: auth(alice), payload: { name: 'Личное' } })).data;
    const task = json<{ data: { id: string } }>(
      await ctx.app.inject({ method: 'POST', url: '/api/tasks', headers: auth(alice), payload: { title: 'T', prompt: 'P', cron: '0 9 * * *' } }),
    ).data;
    const docBody = multipart({ name: 'secret.txt', mime: 'text/plain', data: Buffer.from('Секретный код: 7741') });
    const doc = json<{ data: { id: string } }>(
      await ctx.app.inject({ method: 'POST', url: '/api/documents', headers: { ...auth(alice), ...docBody.headers }, payload: docBody.payload }),
    ).data;
    await ctx.services.ingestor.whenIdle();

    const probes = [
      ctx.app.inject({ method: 'GET', url: `/api/chats/${chat.id}`, headers: auth(bob) }),
      ctx.app.inject({ method: 'PATCH', url: `/api/chats/${chat.id}`, headers: auth(bob), payload: { title: 'x' } }),
      ctx.app.inject({ method: 'POST', url: `/api/chats/${chat.id}/messages`, headers: auth(bob), payload: { text: 'x' } }),
      ctx.app.inject({ method: 'GET', url: `/api/projects/${project.id}`, headers: auth(bob) }),
      ctx.app.inject({ method: 'GET', url: `/api/tasks/${task.id}`, headers: auth(bob) }),
      ctx.app.inject({ method: 'POST', url: `/api/tasks/${task.id}/run`, headers: auth(bob) }),
      ctx.app.inject({ method: 'GET', url: `/api/documents/${doc.id}`, headers: auth(bob) }),
      ctx.app.inject({ method: 'DELETE', url: `/api/documents/${doc.id}`, headers: auth(bob) }),
    ];
    for (const response of await Promise.all(probes)) expect(response.statusCode).toBe(404);

    const search = json<{ data: { results: unknown[] } }>(
      await ctx.app.inject({ method: 'POST', url: '/api/search', headers: auth(bob), payload: { query: 'секретный код' } }),
    );
    expect(search.data.results).toEqual([]);
    const bobChats = json<{ data: unknown[] }>(await ctx.app.inject({ method: 'GET', url: '/api/chats', headers: auth(bob) }));
    expect(bobChats.data).toEqual([]);
  });
});
