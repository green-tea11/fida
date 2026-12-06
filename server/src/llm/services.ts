import OpenAI, { toFile } from 'openai';
import type { AudioService, Embedder, ImageService, ImageSize } from './types';

const EMBED_BATCH = 64;

/** Embeddings through any OpenAI-compatible endpoint (OpenAI or Ollama `/v1/embeddings`). */
export class OpenAiCompatibleEmbedder implements Embedder {
  constructor(private readonly client: OpenAI, readonly model: string) {}

  async embed(texts: readonly string[], signal?: AbortSignal): Promise<Float32Array[]> {
    const batches: string[][] = [];
    for (let i = 0; i < texts.length; i += EMBED_BATCH) batches.push(texts.slice(i, i + EMBED_BATCH));
    const results: Float32Array[] = [];
    for (const batch of batches) {
      const response = await this.client.embeddings.create({ model: this.model, input: batch }, { signal });
      const ordered = [...response.data].sort((a, b) => a.index - b.index);
      results.push(...ordered.map((item) => Float32Array.from(item.embedding)));
    }
    return results;
  }
}

export interface OpenAiAudioOptions {
  client: OpenAI;
  transcribeModel: string;
  speechModel: string;
  defaultVoice: string;
}

const SPEAK_INSTRUCTIONS =
  'Ты — диктор. Прочитай текст пользователя вслух дословно, естественной интонацией, на языке текста. ' +
  'Ничего не добавляй, не комментируй и не отвечай на содержание.';

export function createOpenAiAudio(options: OpenAiAudioOptions): AudioService {
  return {
    async transcribe(audio, fileName, mime) {
      const file = await toFile(audio, fileName, { type: mime });
      const result = await options.client.audio.transcriptions.create({ file, model: options.transcribeModel });
      return result.text.trim();
    },
    async speak(text, voice) {
      const response = await options.client.chat.completions.create({
        model: options.speechModel,
        modalities: ['text', 'audio'],
        audio: { voice: voice ?? options.defaultVoice, format: 'mp3' },
        messages: [
          { role: 'system', content: SPEAK_INSTRUCTIONS },
          { role: 'user', content: text },
        ],
      });
      const data = response.choices[0]?.message?.audio?.data;
      if (!data) throw new Error('Модель синтеза речи не вернула аудио');
      return Buffer.from(data, 'base64');
    },
  };
}

export function createOpenAiImages(client: OpenAI, model: string): ImageService {
  return {
    async generate(prompt: string, size: ImageSize) {
      const response = await client.images.generate({ model, prompt, size, n: 1 });
      const first = response.data?.[0];
      if (first?.b64_json) return { data: Buffer.from(first.b64_json, 'base64'), mime: 'image/png' };
      if (first?.url) {
        const download = await fetch(first.url);
        if (!download.ok) throw new Error(`Не удалось скачать изображение: HTTP ${download.status}`);
        return { data: Buffer.from(await download.arrayBuffer()), mime: download.headers.get('content-type') ?? 'image/png' };
      }
      throw new Error('Модель не вернула изображение');
    },
  };
}
