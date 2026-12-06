import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AppError, unavailable, validation } from '../errors';
import { ok, parse, readUpload } from '../http/common';
import { ATTACHMENT_MAX_BYTES } from '../media/uploads';
import type { Services } from '../services';

const VOICE_RATE_LIMIT = { rateLimit: { max: 30, timeWindow: '1 minute' } };
const AUDIO_EXTENSIONS = /\.(m4a|mp3|mp4|mpeg|mpga|wav|webm|ogg|oga|flac|aac|caf|3gp)$/i;

const speakBody = z.object({
  text: z.string().trim().min(1, 'Пустой текст').max(4000, 'Текст длиннее 4000 символов'),
  voice: z.string().trim().max(40).optional(),
});

export function voiceRoutes(app: FastifyInstance, services: Services): void {
  app.post('/api/voice/transcribe', { config: VOICE_RATE_LIMIT }, async (request) => {
    const audio = services.ai.audio;
    if (!audio) throw unavailable('Распознавание речи не настроено: нужен OPENAI_API_KEY');
    const upload = await readUpload(request, ATTACHMENT_MAX_BYTES);
    if (!upload.mime.startsWith('audio/') && !upload.mime.startsWith('video/') && !AUDIO_EXTENSIONS.test(upload.name)) {
      throw validation('Ожидается аудиофайл (m4a, mp3, wav, webm, ogg)');
    }
    const started = Date.now();
    const text = await audio.transcribe(upload.data, upload.name, upload.mime).catch((error: unknown) => {
      request.log.warn({ err: error }, 'Распознавание речи не удалось');
      throw new AppError('internal', 'Не удалось распознать речь, попробуйте ещё раз');
    });
    // what helps when «it does not hear me»: how big the recording was and how much text came back (never the text)
    request.log.info({ bytes: upload.data.length, mime: upload.mime, chars: text.trim().length, ms: Date.now() - started }, 'Распознавание речи');
    return ok({ text: text.trim() });
  });

  app.post('/api/voice/speak', { config: VOICE_RATE_LIMIT }, async (request, reply) => {
    const speak = services.ai.audio?.speak;
    if (!speak) throw unavailable('Синтез речи не настроен');
    const body = parse(speakBody, request.body);
    // клиент ушёл — не тратим платные запросы синтеза на ответ, который некому слушать
    const gone = new AbortController();
    reply.raw.once('close', () => {
      if (!reply.raw.writableFinished) gone.abort();
    });
    const audio = await speak(body.text, body.voice, gone.signal).catch((error: unknown) => {
      request.log.warn({ err: error }, 'Синтез речи не удался');
      throw new AppError('unavailable', 'Синтез речи сейчас недоступен');
    });
    return reply.header('Content-Type', 'audio/mpeg').header('Cache-Control', 'no-store').send(audio);
  });
}
