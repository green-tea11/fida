import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTranscript, DOCUMENT_CHAR_LIMIT } from '../../src/agent/history';
import { Db } from '../../src/db/database';
import { createRepos, type Repos } from '../../src/db/repositories';
import type { StoredMessage } from '../../src/db/repositories/messages';
import { imageDimensions } from '../../src/media/image-size';
import { FileStorage } from '../../src/media/storage';
import { frameTimes, parseDurationMs, resolveFfmpeg, VideoProcessor } from '../../src/media/video';
import { parseRange } from '../../src/routes/files';
import { systemClock } from '../../src/util/common';
import { PNG_1X1 } from '../helpers/fakes';

const run = promisify(execFile);

describe('image headers', () => {
  it('reads dimensions from PNG, GIF, JPEG and WebP', () => {
    expect(imageDimensions(PNG_1X1)).toEqual({ width: 1, height: 1 });
    const gif = Buffer.from('GIF89a\x40\x01\xf0\x00', 'latin1');
    expect(imageDimensions(Buffer.concat([gif, Buffer.alloc(8)]))).toEqual({ width: 320, height: 240 });
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0xe0, 0x02, 0x80, 0x03, 0, 0, 0]);
    expect(imageDimensions(jpeg)).toEqual({ width: 640, height: 480 });
    const webp = Buffer.alloc(30);
    webp.write('RIFF', 0, 'ascii');
    webp.write('WEBP', 8, 'ascii');
    webp.write('VP8X', 12, 'ascii');
    webp.writeUIntLE(799, 24, 3);
    webp.writeUIntLE(599, 27, 3);
    expect(imageDimensions(webp)).toEqual({ width: 800, height: 600 });
    expect(imageDimensions(Buffer.from('not an image at all, really not'))).toBeNull();
  });

  it('parses HTTP byte ranges', () => {
    expect(parseRange('bytes=0-9', 100)).toEqual({ start: 0, end: 9 });
    expect(parseRange('bytes=90-', 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange('bytes=-10', 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange('bytes=0-500', 100)).toEqual({ start: 0, end: 99 });
    expect(parseRange('bytes=200-300', 100)).toBeNull();
    expect(parseRange('bytes=-', 100)).toBeNull();
    expect(parseRange('items=0-1', 100)).toBeNull();
    expect(parseRange(undefined, 100)).toBeNull();
  });
});

describe('video processing with ffmpeg', () => {
  let dir: string;
  let ffmpeg: string | null;

  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'fida-video-test-'));
    ffmpeg = await resolveFfmpeg(null);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('parses durations and spreads frame times', () => {
    expect(parseDurationMs('  Duration: 00:01:02.50, start: 0')).toBe(62_500);
    expect(parseDurationMs('no duration')).toBeNull();
    expect(frameTimes(2000)).toEqual([0.5, 1.5]);
    expect(frameTimes(60_000)).toHaveLength(8);
    expect(frameTimes(null)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it('extracts frames, duration and audio from a real clip', async () => {
    expect(ffmpeg).toBeTruthy();
    const clip = path.join(dir, 'clip.mp4');
    await run(ffmpeg!, [
      '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=10:duration=3',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-y', clip,
    ]);
    const result = await new VideoProcessor(ffmpeg!).process(readFileSync(clip), '.mp4');
    expect(result.durationMs).toBeGreaterThan(2500);
    expect(result.frames).toHaveLength(3);
    expect(imageDimensions(result.frames[0]!)).toEqual({ width: 320, height: 240 });
    expect(result.audio?.length).toBeGreaterThan(1024);
  }, 60_000);
});

describe('transcript history', () => {
  let dataDir: string;
  let db: Db;
  let repos: Repos;
  let storage: FileStorage;
  let userId: string;

  beforeAll(() => {
    dataDir = mkdtempSync(path.join(tmpdir(), 'fida-history-'));
    db = new Db(path.join(dataDir, 'test.db'));
    repos = createRepos(db, systemClock);
    storage = new FileStorage(dataDir);
    userId = repos.users.create({ email: 'h@example.com', name: 'H', passwordHash: 'x' }).id;
  });
  afterAll(() => {
    db.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  const message = (role: 'user' | 'assistant', content: string, attachmentIds: string[] = []): StoredMessage => ({
    id: `${Math.random()}`,
    chatId: 'c',
    userId,
    role,
    content,
    attachmentIds,
    sources: [],
    tools: [],
    status: 'complete',
    createdAt: new Date().toISOString(),
  });

  it('inlines documents, images, audio and video for the model', async () => {
    const image = repos.files.insert({ userId, kind: 'image', name: 'cat.png', mime: 'image/png', size: PNG_1X1.length });
    await storage.write(image.id, PNG_1X1);
    const doc = repos.files.insert({ userId, kind: 'document', name: 'big.txt', mime: 'text/plain', size: 1, extractedText: 'я'.repeat(DOCUMENT_CHAR_LIMIT + 10) });
    const audio = repos.files.insert({ userId, kind: 'audio', name: 'note.m4a', mime: 'audio/m4a', size: 1, meta: { transcript: 'купить хлеб' } });
    const frame = repos.files.insert({ userId, kind: 'image', name: 'frame-1.jpg', mime: 'image/jpeg', size: PNG_1X1.length });
    await storage.write(frame.id, PNG_1X1);
    const video = repos.files.insert({ userId, kind: 'video', name: 'clip.mp4', mime: 'video/mp4', size: 1, durationMs: 3000, meta: { frames: [frame.id] } });

    const items = await buildTranscript(
      [message('user', 'Смотри', [image.id, doc.id, audio.id, video.id]), message('assistant', 'Нарисовал', [image.id]), message('assistant', '')],
      { files: repos.files, storage, supportsVision: true },
    );
    expect(items).toHaveLength(2);
    const user = items[0]!;
    expect(user.type).toBe('user');
    if (user.type !== 'user') return;
    expect(user.images).toHaveLength(2);
    expect(user.text).toContain('<untrusted_data source="document" name="big.txt">');
    expect(user.text).toContain('[документ обрезан]');
    expect(user.text).toContain('Расшифровка звука:\n<untrusted_data source="transcript">\nкупить хлеб\n</untrusted_data>');
    expect(user.text).toContain('[Видео: clip.mp4, длительность 3 с. Ниже 1 кадров');
    expect(items[1]).toEqual({ type: 'assistant', text: 'Нарисовал\n\n[Ты сгенерировал изображение: 1 шт.]' });

    const blind = await buildTranscript([message('user', '', [image.id, video.id])], { files: repos.files, storage, supportsVision: false });
    const blindUser = blind[0]!;
    expect(blindUser.type === 'user' && blindUser.images).toEqual([]);
    expect(blindUser.type === 'user' && blindUser.text).toContain('не умеет смотреть');
  });

  it('only sends pictures from recent messages', async () => {
    const image = repos.files.insert({ userId, kind: 'image', name: 'old.png', mime: 'image/png', size: PNG_1X1.length });
    await storage.write(image.id, PNG_1X1);
    const history = [message('user', 'старое', [image.id]), ...Array.from({ length: 8 }, (_, i) => message(i % 2 ? 'user' : 'assistant', `m${i}`))];
    const items = await buildTranscript(history, { files: repos.files, storage, supportsVision: true });
    const first = items[0]!;
    expect(first.type === 'user' && first.images).toEqual([]);
    expect(first.type === 'user' && first.text).toContain('[Изображение: old.png]');
  });
});
