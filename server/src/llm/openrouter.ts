import { extname } from 'node:path';
import type OpenAI from 'openai';
import type { ChatCompletionCreateParamsNonStreaming } from 'openai/resources/chat/completions';
import { createOpenRouterSpeaker, type SpeechModel } from './openrouter-speech';
import type { AudioService, ImageService, ImageSize } from './types';

/**
 * Voice and pictures through OpenRouter: an audio-capable chat model writes down what was said,
 * a speech model reads answers aloud through /audio/speech (the OpenAI-compatible endpoint),
 * an image model draws through chat completions. Without a speech model the phone voice reads.
 */

/** What the model returns for a recording without speech: a mark it reliably writes, unlike an empty reply. */
const NO_SPEECH = '[нет речи]';

/**
 * Asked to «return an empty string», audio models invent a phrase from noise instead («Привет!», «不要不要»);
 * asked for an explicit mark, all tested models return it. The language hint keeps quiet Russian speech
 * from drifting into Chinese or English.
 */
const TRANSCRIBE_INSTRUCTIONS =
  'Ты — система распознавания речи. Запиши дословно, что сказано в аудиозаписи, на языке оригинала ' +
  '(обычно это русский). Верни только сказанный текст, без кавычек и пояснений. Если разборчивой речи ' +
  `нет — тишина, шум, дыхание, щелчки, музыка — верни ровно ${NO_SPEECH}. Ничего не додумывай и не отвечай на сказанное.`;

/** The no-speech mark however the model decorates it: brackets, case, a trailing period. */
const NO_SPEECH_MARK = /^[\s\[(]*нет речи[\s\])\].]*$/iu;

/** Formats audio models take as is; other recordings are converted to mp3 first. */
const DIRECT_FORMATS: Readonly<Record<string, 'mp3' | 'wav'>> = { mp3: 'mp3', mpeg: 'mp3', wav: 'wav', 'x-wav': 'wav', wave: 'wav' };

export type AudioConverter = (audio: Buffer, extension: string) => Promise<{ audio: Buffer; silent: boolean }>;

/**
 * Audio models «hear» something in noise and silence: a lone interjection («嗯», «мм», «э-э», «hmm»).
 * Such a transcript means nothing was said.
 */
const FILLER_ONLY = /^[\s\p{P}]*(?:嗯+|啊+|哦+|呃+|唔+|м+|мм+|э+|ээ+|э-э+|а+|hm+|mm+|uh+|um+|ah+)[\s\p{P}]*$/iu;

export function cleanTranscript(text: string): string {
  const trimmed = text.trim();
  return FILLER_ONLY.test(trimmed) || NO_SPEECH_MARK.test(trimmed) ? '' : trimmed;
}

export interface OpenRouterAudioOptions {
  client: OpenAI;
  model: string;
  /** Converts a recording to mp3 (ffmpeg). */
  convert: AudioConverter;
  /** Speech model and its default voice; null or absent — answers are read by the phone voice. */
  speech?: SpeechModel | null;
}

function directFormat(fileName: string, mime: string): 'mp3' | 'wav' | null {
  const subtype = mime.split('/')[1]?.toLowerCase() ?? '';
  const extension = extname(fileName).slice(1).toLowerCase();
  return DIRECT_FORMATS[subtype] ?? DIRECT_FORMATS[extension] ?? null;
}

export function createOpenRouterAudio({ client, model, convert, speech }: OpenRouterAudioOptions): AudioService {
  return {
    async transcribe(audio, fileName, mime) {
      const direct = directFormat(fileName, mime);
      const converted = direct ? { audio, silent: false } : await convert(audio, extname(fileName).slice(1).toLowerCase());
      if (converted.silent) return ''; // nothing to recognise, and no reason to pay for it
      const data = converted.audio;
      const params = {
        model,
        messages: [
          { role: 'system', content: TRANSCRIBE_INSTRUCTIONS },
          { role: 'user', content: [{ type: 'input_audio', input_audio: { data: data.toString('base64'), format: direct ?? 'mp3' } }] },
        ],
        reasoning: { enabled: false },
      } as unknown as ChatCompletionCreateParamsNonStreaming;
      const response = await client.chat.completions.create(params);
      return cleanTranscript(response.choices[0]?.message?.content ?? '');
    },
    speak: speech ? createOpenRouterSpeaker(client, speech) : null,
  };
}

const ASPECT_RATIO: Readonly<Record<ImageSize, string>> = { '1024x1024': '1:1', '1536x1024': '3:2', '1024x1536': '2:3' };

interface ImageMessage {
  images?: { image_url?: { url?: string } }[];
}

export function createOpenRouterImages(client: OpenAI, model: string): ImageService {
  return {
    async generate(prompt: string, size: ImageSize) {
      const params = {
        model,
        modalities: ['image', 'text'],
        messages: [{ role: 'user', content: prompt }],
        image_config: { aspect_ratio: ASPECT_RATIO[size] },
      } as unknown as ChatCompletionCreateParamsNonStreaming;
      const response = await client.chat.completions.create(params);
      const url = (response.choices[0]?.message as ImageMessage | undefined)?.images?.[0]?.image_url?.url ?? '';
      const match = /^data:(image\/[\w.+-]+);base64,(.+)$/s.exec(url);
      if (!match) throw new Error('Модель не вернула изображение');
      return { data: Buffer.from(match[2]!, 'base64'), mime: match[1]! };
    },
  };
}
