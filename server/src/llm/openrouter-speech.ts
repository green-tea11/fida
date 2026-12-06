import type OpenAI from 'openai';
import type { AudioService } from './types';

/**
 * Speech models read at most a few hundred characters per request (MAI Voice: ~500), so a long answer
 * is read in parts. The parts go out together and the sound is joined in order: a long answer takes
 * about as long to prepare as a short one.
 */
const SPEECH_PART_CHARS = 400;
const SPEECH_PARALLEL = 4;

export interface SpeechModel {
  model: string;
  /** Model-specific voice id, e.g. «ru-RU-Masha:MAI-Voice-2.1-Flash». */
  voice: string;
}

type SpeechParams = Parameters<OpenAI['audio']['speech']['create']>[0];

const pieces = (text: string, separator: RegExp): string[] => text.split(separator).filter(Boolean);

/** Splits text into parts of at most `max` characters: whole sentences where possible, then clauses, then words. */
export function splitForSpeech(text: string, max = SPEECH_PART_CHARS): string[] {
  const parts: string[] = [];
  let current = '';
  const add = (piece: string) => {
    if (!current) current = piece;
    else if (current.length + 1 + piece.length <= max) current = `${current} ${piece}`;
    else {
      parts.push(current);
      current = piece;
    }
  };
  for (const sentence of pieces(text.trim(), /(?<=[.!?…])\s+/)) {
    if (sentence.length <= max) {
      add(sentence);
      continue;
    }
    for (const clause of pieces(sentence, /(?<=[,;:—])\s+/)) {
      if (clause.length <= max) add(clause);
      else pieces(clause, /\s+/).forEach(add); // a single word longer than the limit stays whole
    }
  }
  if (current) parts.push(current);
  return parts;
}

/** A leading ID3v2 tag (10-byte header, syncsafe size) is metadata, not sound: inside joined audio it would be noise. */
function withoutId3(audio: Buffer): Buffer {
  if (audio.length < 10 || audio.toString('latin1', 0, 3) !== 'ID3') return audio;
  const size = ((audio[6]! & 0x7f) << 21) | ((audio[7]! & 0x7f) << 14) | ((audio[8]! & 0x7f) << 7) | (audio[9]! & 0x7f);
  return audio.subarray(10 + size);
}

/** Exported for tests. */
export async function inOrder<T, R>(items: readonly T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array<R>(items.length);
  let next = 0;
  // after the first failure the others stop starting new (paid) requests
  let failed = false;
  const worker = async () => {
    while (!failed && next < items.length) {
      const index = next++;
      try {
        results[index] = await run(items[index]!);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** Reads text aloud in mp3 through /audio/speech, the format the app plays on phones and in browsers alike. */
export function createOpenRouterSpeaker(client: OpenAI, speech: SpeechModel): NonNullable<AudioService['speak']> {
  const read = async (input: string, voice: string, signal?: AbortSignal): Promise<Buffer> => {
    // OpenRouter voices are model-specific ids, wider than the SDK's list of OpenAI voices
    const params = { model: speech.model, input, voice, response_format: 'mp3' } as SpeechParams;
    const response = signal ? await client.audio.speech.create(params, { signal }) : await client.audio.speech.create(params);
    const audio = Buffer.from(await response.arrayBuffer());
    if (audio.length === 0) throw new Error('Модель синтеза речи не вернула звук');
    return audio;
  };
  return async (text, voice, signal) => {
    const sounds = await inOrder(splitForSpeech(text), SPEECH_PARALLEL, (part) => read(part, voice ?? speech.voice, signal));
    return Buffer.concat(sounds.map((sound, index) => (index === 0 ? sound : withoutId3(sound))));
  };
}
