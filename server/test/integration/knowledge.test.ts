import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveFfmpeg, VideoProcessor } from '../../src/media/video';
import { auth, createTestApp, json, multipart, parseSse, register, type TestContext } from '../helpers/app';
import { call, FakeProvider, PNG_1X1, text } from '../helpers/fakes';

const CONTRACT = [
  'Договор аренды № 47-Б заключён между ИП Сапаровым и ТОО «Алтын».',
  'Арендная плата составляет 350 000 тенге в месяц и вносится до пятого числа.',
  'Срок аренды — с 1 марта 2026 года по 28 февраля 2027 года.',
].join('\n\n');

describe('documents, files and search', () => {
  let ctx: TestContext;
  let token: string;

  beforeAll(async () => {
    ctx = await createTestApp({ provider: new FakeProvider() });
    ({ token } = await register(ctx.app));
  });
  afterAll(async () => {
    await ctx.close();
  });

  const upload = (url: string, file: { name: string; mime: string; data: Buffer }, fields: Record<string, string> = {}) => {
    const body = multipart(file, fields);
    return ctx.app.inject({ method: 'POST', url, headers: { ...auth(token), ...body.headers }, payload: body.payload });
  };

  it('indexes a document in the background and finds it with hybrid search', async () => {
    const response = await upload('/api/documents', { name: 'договор.txt', mime: 'text/plain', data: Buffer.from(CONTRACT) });
    expect(response.statusCode).toBe(201);
    const doc = json<{ data: { id: string; status: string } }>(response).data;
    expect(doc.status).toBe('processing');
    await ctx.services.ingestor.whenIdle();

    const detail = json<{ data: { status: string; chunkCount: number; preview: string } }>(
      await ctx.app.inject({ method: 'GET', url: `/api/documents/${doc.id}`, headers: auth(token) }),
    );
    expect(detail.data).toMatchObject({ status: 'ready' });
    expect(detail.data.chunkCount).toBeGreaterThan(0);
    expect(detail.data.preview).toContain('47-Б');

    const search = json<{ data: { results: { documentName: string; text: string }[] } }>(
      await ctx.app.inject({ method: 'POST', url: '/api/search', headers: auth(token), payload: { query: 'арендная плата тенге' } }),
    );
    expect(search.data.results[0]).toMatchObject({ documentName: 'договор.txt' });
    expect(search.data.results[0]!.text).toContain('350 000');

    const me = json<{ data: { stats: { documents: number; chunks: number } } }>(await ctx.app.inject({ method: 'GET', url: '/api/me', headers: auth(token) }));
    expect(me.data.stats.documents).toBe(1);
  });

  it('lets the agent answer from documents with cited sources', async () => {
    const chat = json<{ data: { id: string } }>(await ctx.app.inject({ method: 'POST', url: '/api/chats', headers: auth(token), payload: { title: 'Договор' } })).data;
    ctx.provider.enqueue(call('search_knowledge', { query: 'арендная плата' }, 'k1'), text('Плата — 350 000 тенге в месяц [1].'));
    const events = parseSse(
      (await ctx.app.inject({ method: 'POST', url: `/api/chats/${chat.id}/messages`, headers: auth(token), payload: { text: 'Сколько стоит аренда?' } })).body,
    );
    const sources = events.find((event) => event.event === 'sources')!.data as { sources: { type: string; title: string; chunkIndex: number }[] };
    expect(sources.sources[0]).toMatchObject({ type: 'document', title: 'договор.txt' });
    const instructions = ctx.provider.requests.at(-1)!.instructions;
    expect(instructions).toContain('договор.txt');
  });

  it('keeps project documents inside the project', async () => {
    const project = json<{ data: { id: string } }>(await ctx.app.inject({ method: 'POST', url: '/api/projects', headers: auth(token), payload: { name: 'Курсовая' } })).data;
    const response = await upload('/api/documents', { name: 'notes.md', mime: 'text/markdown', data: Buffer.from('# Заметки\n\nМетодология: опрос 120 студентов.') }, { projectId: project.id });
    expect(json<{ data: { projectId: string } }>(response).data.projectId).toBe(project.id);
    await ctx.services.ingestor.whenIdle();
    const shared = json<{ data: unknown[] }>(await ctx.app.inject({ method: 'GET', url: '/api/documents?projectId=none', headers: auth(token) }));
    const inProject = json<{ data: unknown[] }>(await ctx.app.inject({ method: 'GET', url: `/api/documents?projectId=${project.id}`, headers: auth(token) }));
    expect(shared.data).toHaveLength(1);
    expect(inProject.data).toHaveLength(1);
    const bad = await upload('/api/documents', { name: 'x.txt', mime: 'text/plain', data: Buffer.from('x') }, { projectId: 'missing' });
    expect(bad.statusCode).toBe(404);
  });

  it('rejects unsupported documents and deletes documents', async () => {
    const bad = await upload('/api/documents', { name: 'tool.exe', mime: 'application/octet-stream', data: Buffer.from('MZ') });
    expect(bad.statusCode).toBe(400);
    const notMultipart = await ctx.app.inject({ method: 'POST', url: '/api/documents', headers: auth(token), payload: { a: 1 } });
    expect(notMultipart.statusCode).toBe(400);

    const doc = json<{ data: { id: string } }>(await upload('/api/documents', { name: 'tmp.txt', mime: 'text/plain', data: Buffer.from('Временный файл') })).data;
    await ctx.services.ingestor.whenIdle();
    expect(json(await ctx.app.inject({ method: 'DELETE', url: `/api/documents/${doc.id}`, headers: auth(token) }))).toEqual({ data: { ok: true } });
    expect((await ctx.app.inject({ method: 'GET', url: `/api/documents/${doc.id}`, headers: auth(token) })).statusCode).toBe(404);
  });

  it('marks unreadable documents as failed', async () => {
    const doc = json<{ data: { id: string } }>(await upload('/api/documents', { name: 'broken.pdf', mime: 'application/pdf', data: Buffer.from('not a pdf') })).data;
    await ctx.services.ingestor.whenIdle();
    const detail = json<{ data: { status: string; error: string } }>(await ctx.app.inject({ method: 'GET', url: `/api/documents/${doc.id}`, headers: auth(token) }));
    expect(detail.data.status).toBe('error');
    expect(detail.data.error).toBeTruthy();
  });

  it('uploads image and document attachments and serves them by signed URL', async () => {
    const image = await upload('/api/files', { name: 'dot.png', mime: 'image/png', data: PNG_1X1 });
    expect(image.statusCode).toBe(201);
    const attachment = json<{ data: { id: string; kind: string; width: number; url: string } }>(image).data;
    expect(attachment).toMatchObject({ kind: 'image', width: 1 });

    const ok = await ctx.app.inject({ method: 'GET', url: attachment.url });
    expect(ok.statusCode).toBe(200);
    expect(ok.rawPayload.equals(PNG_1X1)).toBe(true);
    const ranged = await ctx.app.inject({ method: 'GET', url: attachment.url, headers: { range: 'bytes=0-3' } });
    expect(ranged.statusCode).toBe(206);
    expect(ranged.rawPayload.length).toBe(4);
    const tampered = await ctx.app.inject({ method: 'GET', url: attachment.url.replace(/sig=[^&]+/, 'sig=0000000000000000000000') });
    expect(tampered.statusCode).toBe(403);

    const doc = await upload('/api/files', { name: 'заметка.txt', mime: 'text/plain', data: Buffer.from('Пароль от Wi-Fi: апельсин') });
    const docAttachment = json<{ data: { id: string; kind: string } }>(doc).data;
    expect(docAttachment.kind).toBe('document');
    const html = await ctx.app.inject({ method: 'GET', url: json<{ data: { url: string } }>(doc).data.url });
    expect(html.headers['content-type']).toBe('application/octet-stream');

    const chat = json<{ data: { id: string } }>(await ctx.app.inject({ method: 'POST', url: '/api/chats', headers: auth(token), payload: { title: 'Вложения' } })).data;
    ctx.provider.enqueue(text('Вижу картинку и заметку.'));
    const events = parseSse(
      (await ctx.app.inject({
        method: 'POST',
        url: `/api/chats/${chat.id}/messages`,
        headers: auth(token),
        payload: { text: 'Что тут?', attachmentIds: [attachment.id, docAttachment.id] },
      })).body,
    );
    const user = events[0]!.data as { message: { attachments: unknown[] } };
    expect(user.message.attachments).toHaveLength(2);
    const sent = ctx.provider.requests.at(-1)!.items.at(-1)!;
    expect(sent).toMatchObject({ type: 'user', text: expect.stringContaining('апельсин') });
    expect(sent.type === 'user' && sent.images[0]?.dataUrl.startsWith('data:image/png;base64,')).toBe(true);
  });

  it('turns an uploaded video into frames the model can see', async () => {
    const ffmpeg = await resolveFfmpeg(null);
    expect(ffmpeg).toBeTruthy();
    const dir = mkdtempSync(path.join(tmpdir(), 'fida-clip-'));
    const local = await createTestApp({ video: new VideoProcessor(ffmpeg!) });
    try {
      const clip = path.join(dir, 'clip.mp4');
      await promisify(execFile)(ffmpeg!, [
        '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=10:duration=2',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-y', clip,
      ]);
      const user = await register(local.app);
      const body = multipart({ name: 'clip.mp4', mime: 'video/mp4', data: readFileSync(clip) });
      const response = await local.app.inject({ method: 'POST', url: '/api/files/video', headers: { ...auth(user.token), ...body.headers }, payload: body.payload });
      expect(response.statusCode).toBe(201);
      const video = json<{ data: { id: string; kind: string; durationMs: number; frames: { kind: string; url: string }[] } }>(response).data;
      expect(video.kind).toBe('video');
      expect(video.durationMs).toBeGreaterThan(1500);
      expect(video.frames).toHaveLength(2);
      expect((await local.app.inject({ method: 'GET', url: video.frames[0]!.url })).statusCode).toBe(200);

      const chat = json<{ data: { id: string } }>(await local.app.inject({ method: 'POST', url: '/api/chats', headers: auth(user.token), payload: {} })).data;
      await local.app.inject({ method: 'POST', url: `/api/chats/${chat.id}/messages`, headers: auth(user.token), payload: { text: 'Что на видео?', attachmentIds: [video.id] } });
      const sent = local.provider.requests.at(-1)!.items.at(-1)!;
      expect(sent.type === 'user' && sent.images).toHaveLength(2);

      const notVideo = multipart({ name: 'a.txt', mime: 'text/plain', data: Buffer.from('x') });
      const rejected = await local.app.inject({ method: 'POST', url: '/api/files/video', headers: { ...auth(user.token), ...notVideo.headers }, payload: notVideo.payload });
      expect(rejected.statusCode).toBe(400);
      const broken = multipart({ name: 'b.mp4', mime: 'video/mp4', data: Buffer.from('not a video') });
      const failed = await local.app.inject({ method: 'POST', url: '/api/files/video', headers: { ...auth(user.token), ...broken.headers }, payload: broken.payload });
      expect(failed.statusCode).toBe(400);
    } finally {
      await local.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('rejects unsupported attachments and video without ffmpeg', async () => {
    const heic = await upload('/api/files', { name: 'photo.heic', mime: 'image/heic', data: Buffer.from('xx') });
    expect(heic.statusCode).toBe(400);
    const video = await upload('/api/files', { name: 'clip.mp4', mime: 'video/mp4', data: Buffer.from('xx') });
    expect(video.statusCode).toBe(400);
    const unavailable = await upload('/api/files/video', { name: 'clip.mp4', mime: 'video/mp4', data: Buffer.from('xx') });
    expect(unavailable.statusCode).toBe(503);
  });
});
