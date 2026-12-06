import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FFMPEG_PROTOCOLS, looksLikeAudio } from './sniff';
import { runFfmpeg } from './video';

/** Only these extensions reach the temp file name; anything else is treated as a generic recording. */
const SAFE_EXTENSION = /^[a-z0-9]{1,5}$/;
/** Loudest moment quieter than this (dBFS) means nobody spoke: a phone mic in a quiet room peaks well above it. */
const SILENCE_DB = -50;

export interface ConvertedVoice {
  audio: Buffer;
  /** Nothing louder than room noise: the recording is not worth sending to a speech model. */
  silent: boolean;
}

/** ffmpeg's volumedetect prints `max_volume: -23.4 dB` (or `-inf dB` for digital silence). */
function maxVolume(stderr: string): number | null {
  const match = /max_volume:\s*(-?inf|-?\d+(?:\.\d+)?)\s*dB/i.exec(stderr);
  if (!match) return null;
  return /inf/i.test(match[1]!) ? Number.NEGATIVE_INFINITY : Number(match[1]);
}

/**
 * Converts a voice recording (m4a from phones, webm from browsers) to mono 16 kHz mp3, the format
 * audio models accept everywhere, and measures its loudest moment on the way. Runs ffmpeg without
 * a shell in a private temp folder.
 */
export async function convertVoice(ffmpeg: string, input: Buffer, extension: string): Promise<ConvertedVoice> {
  if (!looksLikeAudio(input)) throw new Error('Не удалось прочитать запись голоса. Попробуйте записать ещё раз.');
  const ext = SAFE_EXTENSION.test(extension) ? extension : 'bin';
  const dir = await mkdtemp(path.join(tmpdir(), 'fida-voice-'));
  try {
    const source = path.join(dir, `in.${ext}`);
    const target = path.join(dir, 'out.mp3');
    await writeFile(source, input);
    const result = await runFfmpeg(ffmpeg, [
      '-hide_banner', '-loglevel', 'info', '-y', ...FFMPEG_PROTOCOLS, '-i', source,
      '-vn', '-ac', '1', '-ar', '16000', '-af', 'volumedetect', '-b:a', '48k', target,
    ]);
    if (result.code !== 0) throw new Error('Не удалось прочитать запись голоса. Попробуйте записать ещё раз.');
    const peak = maxVolume(result.stderr);
    return { audio: await readFile(target), silent: peak !== null && peak < SILENCE_DB };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
