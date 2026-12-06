import { describe, expect, it, vi } from 'vitest';
import { ChatLocks } from '../../src/agent/chat-locks';
import { inOrder } from '../../src/llm/openrouter-speech';
import { looksLikeAudio, looksLikeVideo } from '../../src/media/sniff';
import { VideoProcessor } from '../../src/media/video';
import { convertVoice } from '../../src/media/audio';
import { UploadService } from '../../src/media/uploads';
import { Semaphore } from '../../src/util/semaphore';
import { silentLogger } from '../helpers/fakes';

const bytes = (...parts: Array<string | number[]>): Buffer =>
  Buffer.concat(parts.map((part) => (typeof part === 'string' ? Buffer.from(part, 'latin1') : Buffer.from(part))));

describe('file signature sniffing', () => {
  const mp4 = bytes([0, 0, 0, 24], 'ftypisom', [0, 0, 0, 0]);
  const webm = bytes([0x1a, 0x45, 0xdf, 0xa3], 'xxxxxxxx');
  const avi = bytes('RIFF', [0, 0, 0, 0], 'AVI LIST');
  const wav = bytes('RIFF', [0, 0, 0, 0], 'WAVEfmt ');

  it('accepts real video containers', () => {
    for (const data of [mp4, webm, avi]) expect(looksLikeVideo(data)).toBe(true);
  });

  it('rejects playlists and text posing as media', () => {
    const hls = Buffer.from('#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:0\nfile:///etc/passwd\n');
    const concat = Buffer.from("ffconcat version 1.0\nfile '/etc/passwd'\n");
    for (const data of [hls, concat, Buffer.alloc(0), Buffer.from('ftyp')]) {
      expect(looksLikeVideo(data)).toBe(false);
      expect(looksLikeAudio(data)).toBe(false);
    }
    expect(looksLikeVideo(wav)).toBe(false);
  });

  it('accepts the audio formats phones and browsers produce', () => {
    const samples = [wav, mp4, webm, bytes('OggS', [0, 2]), bytes('ID3', [4, 0, 0]), bytes('fLaC', [0]), bytes([0xff, 0xfb, 0x90, 0x00]), bytes([0xff, 0xf1, 0x50, 0x80])];
    for (const data of samples) expect(looksLikeAudio(data)).toBe(true);
    expect(looksLikeAudio(bytes([0xff, 0x10, 0, 0]))).toBe(false);
  });

  it('refuses to run ffmpeg on a non-media body', async () => {
    const playlist = Buffer.from('#EXTM3U\nhttp://127.0.0.1/secret\n');
    await expect(new VideoProcessor('definitely-not-run').process(playlist, '.m3u8')).rejects.toThrow(/не похоже на видео/);
    await expect(convertVoice('definitely-not-run', playlist, 'm3u8')).rejects.toThrow(/запись голоса/);
  });
});

describe('Semaphore', () => {
  it('never runs more than the limit at once and releases slots after failures', async () => {
    const semaphore = new Semaphore(2);
    let active = 0;
    let peak = 0;
    const task = (fail: boolean) => semaphore.run(async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      if (fail) throw new Error('boom');
    });
    const results = await Promise.allSettled([task(false), task(true), task(false), task(false), task(true), task(false)]);
    expect(peak).toBe(2);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(2);
    await expect(semaphore.run(async () => 'free')).resolves.toBe('free');
  });
});

describe('ChatLocks', () => {
  it('lets one holder in at a time', () => {
    const locks = new ChatLocks();
    expect(locks.tryAcquire('c')).toBe(true);
    expect(locks.tryAcquire('c')).toBe(false);
    expect(locks.tryAcquire('other')).toBe(true);
    locks.release('c');
    expect(locks.tryAcquire('c')).toBe(true);
  });
});

describe('inOrder (speech parts)', () => {
  it('stops starting new requests after the first failure', async () => {
    const started: number[] = [];
    const run = vi.fn(async (item: number) => {
      started.push(item);
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (item === 1) throw new Error('tts failed');
      return item;
    });
    await expect(inOrder([0, 1, 2, 3, 4, 5, 6, 7], 2, run)).rejects.toThrow('tts failed');
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(started.length).toBeLessThan(8);
    expect(started).not.toContain(7);
  });
});

describe('UploadService cleanup', () => {
  it('removes stored bytes when the file row cannot be saved', async () => {
    const written = new Set<string>();
    const storage = {
      write: vi.fn(async (id: string) => void written.add(id)),
      remove: vi.fn(async (id: string) => void written.delete(id)),
    };
    const repos = { files: { insert: vi.fn(() => { throw new Error('db down'); }) } };
    const uploads = new UploadService({ repos, storage, audio: null, video: null, logger: silentLogger } as never);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAfbLI3wAAAABJRU5ErkJggg==', 'base64');
    await expect(uploads.saveAttachment('u', { name: 'a.png', mime: 'image/png', data: png } as never)).rejects.toThrow('db down');
    expect(storage.write).toHaveBeenCalledTimes(1);
    expect(written.size).toBe(0);
  });

  it('removes already saved frames when a later frame fails', async () => {
    const written = new Set<string>();
    const rows = new Set<string>();
    let inserts = 0;
    const storage = { write: vi.fn(async (id: string) => void written.add(id)), remove: vi.fn(async (id: string) => void written.delete(id)) };
    const repos = {
      files: {
        insert: vi.fn((file: { id: string }) => {
          inserts += 1;
          if (inserts === 3) throw new Error('db down');
          rows.add(file.id);
          return file;
        }),
        delete: vi.fn((id: string) => void rows.delete(id)),
      },
    };
    const video = { process: async () => ({ durationMs: 1000, frames: [Buffer.from('a'), Buffer.from('b'), Buffer.from('c')], audio: null }) };
    const uploads = new UploadService({ repos, storage, audio: null, video, logger: silentLogger } as never);
    await expect(uploads.saveVideo('u', { name: 'v.mp4', mime: 'video/mp4', data: Buffer.from('x') } as never)).rejects.toThrow('db down');
    expect(written.size).toBe(0);
    expect(rows.size).toBe(0);
  });
});
