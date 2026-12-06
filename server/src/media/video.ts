import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ffmpegStatic from 'ffmpeg-static';
import { FFMPEG_PROTOCOLS, looksLikeVideo } from './sniff';

export const MAX_FRAMES = 8;
const FRAME_WIDTH = 768;
const STEP_TIMEOUT_MS = 60_000;

export interface RunResult {
  code: number;
  stderr: string;
}

/** Runs ffmpeg with an argument list (no shell); resolves with the exit code instead of throwing. */
export function runFfmpeg(binary: string, args: readonly string[]): Promise<RunResult> {
  return run(binary, args);
}

function run(binary: string, args: readonly string[]): Promise<RunResult> {
  return new Promise((resolve) => {
    execFile(binary, args, { timeout: STEP_TIMEOUT_MS, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (error, _stdout, stderr) => {
      const code = error ? (typeof error.code === 'number' ? error.code : 1) : 0;
      resolve({ code, stderr: String(stderr) });
    });
  });
}

/** Finds a working ffmpeg: FFMPEG_PATH, then the bundled ffmpeg-static binary, then PATH. */
export async function resolveFfmpeg(configured: string | null): Promise<string | null> {
  const candidates = [configured, ffmpegStatic as unknown as string | null, 'ffmpeg'].filter(
    (candidate): candidate is string => Boolean(candidate),
  );
  for (const candidate of candidates) {
    if (candidate !== 'ffmpeg' && !existsSync(candidate)) continue;
    const result = await run(candidate, ['-hide_banner', '-version']);
    if (result.code === 0) return candidate;
  }
  return null;
}

export function parseDurationMs(stderr: string): number | null {
  const match = /Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(stderr);
  if (!match) return null;
  const [, h, m, s] = match;
  return Math.round(((Number(h) * 60 + Number(m)) * 60 + Number(s)) * 1000);
}

/** Evenly spaced timestamps (seconds) in the middle of equal slices of the video. */
export function frameTimes(durationMs: number | null, count = MAX_FRAMES): number[] {
  if (!durationMs || durationMs <= 0) return Array.from({ length: count }, (_, i) => i);
  const seconds = durationMs / 1000;
  const frames = Math.max(1, Math.min(count, Math.ceil(seconds)));
  return Array.from({ length: frames }, (_, i) => Number(((seconds * (i + 0.5)) / frames).toFixed(2)));
}

export interface ProcessedVideo {
  durationMs: number | null;
  frames: Buffer[];
  audio: Buffer | null;
}

export class VideoProcessor {
  constructor(private readonly ffmpeg: string) {}

  async process(data: Buffer, extension: string): Promise<ProcessedVideo> {
    if (!looksLikeVideo(data)) throw new Error('Содержимое файла не похоже на видео');
    const dir = await mkdtemp(path.join(tmpdir(), 'fida-video-'));
    try {
      const input = path.join(dir, `input${extension || '.mp4'}`);
      await writeFile(input, data);
      const probe = await run(this.ffmpeg, ['-hide_banner', ...FFMPEG_PROTOCOLS, '-i', input]);
      const durationMs = parseDurationMs(probe.stderr);
      const frames = await this.extractFrames(input, dir, durationMs);
      const audio = await this.extractAudio(input, dir);
      return { durationMs, frames, audio };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  private async extractFrames(input: string, dir: string, durationMs: number | null): Promise<Buffer[]> {
    const frames: Buffer[] = [];
    for (const [index, time] of frameTimes(durationMs).entries()) {
      const output = path.join(dir, `frame_${index}.jpg`);
      const result = await run(this.ffmpeg, [
        '-hide_banner', '-loglevel', 'error', '-ss', String(time), ...FFMPEG_PROTOCOLS, '-i', input,
        '-frames:v', '1', '-vf', `scale='min(${FRAME_WIDTH},iw)':-2`, '-q:v', '4', '-y', output,
      ]);
      if (result.code === 0 && existsSync(output)) frames.push(await readFile(output));
    }
    return frames;
  }

  private async extractAudio(input: string, dir: string): Promise<Buffer | null> {
    const output = path.join(dir, 'audio.mp3');
    const result = await run(this.ffmpeg, [
      '-hide_banner', '-loglevel', 'error', ...FFMPEG_PROTOCOLS, '-i', input, '-vn', '-ac', '1', '-ar', '16000', '-b:a', '48k', '-y', output,
    ]);
    if (result.code !== 0 || !existsSync(output)) return null;
    const info = await stat(output);
    return info.size > 1024 ? readFile(output) : null;
  }
}
