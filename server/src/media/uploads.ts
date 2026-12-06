import path from 'node:path';
import type { Logger } from 'pino';
import type { Repos } from '../db/repositories';
import type { StoredFile } from '../db/repositories/files';
import { AppError, unavailable, validation } from '../errors';
import type { Upload } from '../http/common';
import type { AudioService } from '../llm/types';
import { detectFormat, extractDocumentText } from '../rag/extract';
import { userFacingDocumentError } from '../rag/extraction-error';
import type { AttachmentKind } from '../types';
import { newId } from '../util/common';
import { Semaphore } from '../util/semaphore';
import { imageDimensions, SUPPORTED_IMAGE_MIMES } from './image-size';
import type { FileStorage } from './storage';
import type { VideoProcessor } from './video';

export const ATTACHMENT_MAX_BYTES = 25 * 1024 * 1024;
export const VIDEO_MAX_BYTES = 100 * 1024 * 1024;
const TRANSCRIPT_LIMIT = 20_000;
/** Видео целиком лежит в памяти и гоняется через ffmpeg: больше двух задач на весь сервер не берём. */
const VIDEO_CONCURRENCY = 2;
type NewFile = Parameters<Repos['files']['insert']>[0] & { id: string };

export interface UploadDeps {
  repos: Repos;
  storage: FileStorage;
  audio: AudioService | null;
  video: VideoProcessor | null;
  logger: Logger;
}

/** Decides what an uploaded chat attachment is; throws a Russian validation error otherwise. */
export function attachmentKind(name: string, mime: string): Exclude<AttachmentKind, 'video'> {
  if ((SUPPORTED_IMAGE_MIMES as readonly string[]).includes(mime)) return 'image';
  if (mime.startsWith('image/')) throw validation('Поддерживаются изображения PNG, JPEG, WebP и GIF');
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('video/')) throw validation('Видео загружайте через /api/files/video');
  if (detectFormat(name, mime)) return 'document';
  throw validation('Этот тип файла не поддерживается');
}

/** Stores chat attachments and prepares them for the model (text, transcript, video frames). */
export class UploadService {
  /** Users whose video is being processed right now: one ffmpeg job per user at a time. */
  private readonly videoBusy = new Set<string>();
  private readonly videoSlots = new Semaphore(VIDEO_CONCURRENCY);

  constructor(private readonly deps: UploadDeps) {}

  async saveAttachment(userId: string, upload: Upload): Promise<StoredFile> {
    const kind = attachmentKind(upload.name, upload.mime);
    const id = newId();
    const base = { id, userId, kind, name: upload.name, mime: upload.mime, size: upload.data.length };
    if (kind === 'image') {
      const size = imageDimensions(upload.data);
      if (!size) throw validation('Не удалось прочитать изображение');
      return this.store(upload.data, { ...base, width: size.width, height: size.height });
    }
    if (kind === 'document') {
      const text = await this.extract(upload);
      return this.store(upload.data, { ...base, extractedText: text });
    }
    const transcript = await this.transcribe(upload.data, upload.name, upload.mime);
    return this.store(upload.data, { ...base, meta: transcript ? { transcript } : {} });
  }

  async saveVideo(userId: string, upload: Upload): Promise<StoredFile> {
    const processor = this.deps.video;
    if (!processor) throw unavailable('Обработка видео недоступна: на сервере не найден ffmpeg');
    if (!upload.mime.startsWith('video/')) throw validation('Ожидается видеофайл');
    if (this.videoBusy.has(userId)) throw new AppError('conflict', 'Предыдущее видео ещё обрабатывается — подождите немного');
    this.videoBusy.add(userId);
    try {
      return await this.videoSlots.run(() => this.processVideo(userId, upload, processor));
    } finally {
      this.videoBusy.delete(userId);
    }
  }

  private async processVideo(userId: string, upload: Upload, processor: VideoProcessor): Promise<StoredFile> {
    const processed = await processor.process(upload.data, path.extname(upload.name).toLowerCase()).catch((error: unknown) => {
      this.deps.logger.warn({ err: error }, 'Не удалось обработать видео');
      throw validation('Не удалось обработать видео — попробуйте другой формат (MP4, MOV)');
    });
    if (processed.frames.length === 0) throw validation('Не удалось извлечь кадры из видео');
    const frameIds = await this.saveFrames(userId, processed.frames);
    try {
      const transcript = processed.audio ? await this.transcribe(processed.audio, 'audio.mp3', 'audio/mpeg') : null;
      return await this.store(upload.data, {
        id: newId(),
        userId,
        kind: 'video',
        name: upload.name,
        mime: upload.mime,
        size: upload.data.length,
        durationMs: processed.durationMs,
        meta: { frames: frameIds, ...(transcript ? { transcript } : {}) },
      });
    } catch (error) {
      await Promise.all(frameIds.map((frameId) => this.discard(frameId)));
      throw error;
    }
  }

  /** Writes the bytes, then the row; if the row cannot be saved the bytes are removed, so nothing is orphaned. */
  private async store(data: Buffer, file: NewFile): Promise<StoredFile> {
    await this.deps.storage.write(file.id, data).catch(async (error: unknown) => {
      await this.deps.storage.remove(file.id).catch(() => undefined); // a half-written file
      throw error;
    });
    try {
      return this.deps.repos.files.insert(file);
    } catch (error) {
      await this.deps.storage.remove(file.id).catch(() => undefined);
      throw error;
    }
  }

  private async discard(id: string): Promise<void> {
    try {
      this.deps.repos.files.delete(id);
    } catch (error) {
      this.deps.logger.warn({ err: error, fileId: id }, 'Не удалось удалить строку файла');
    }
    await this.deps.storage.remove(id).catch(() => undefined);
  }

  /** All frames or none: when one fails, the ones already saved are removed. */
  private async saveFrames(userId: string, frames: readonly Buffer[]): Promise<string[]> {
    const results = await Promise.allSettled(frames.map((frame, index) => this.saveFrame(userId, frame, index)));
    const saved = results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
    const failure = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
    if (failure) {
      await Promise.all(saved.map((id) => this.discard(id)));
      throw failure.reason;
    }
    return saved;
  }

  private async saveFrame(userId: string, frame: Buffer, index: number): Promise<string> {
    const id = newId();
    const size = imageDimensions(frame);
    await this.store(frame, {
      id,
      userId,
      kind: 'image',
      name: `frame-${index + 1}.jpg`,
      mime: 'image/jpeg',
      size: frame.length,
      width: size?.width ?? null,
      height: size?.height ?? null,
    });
    return id;
  }

  private async extract(upload: Upload): Promise<string> {
    try {
      return await extractDocumentText(upload.data, upload.name, upload.mime);
    } catch (error) {
      this.deps.logger.warn({ err: error }, 'Не удалось извлечь текст вложения');
      throw validation(userFacingDocumentError(error));
    }
  }

  private async transcribe(data: Buffer, name: string, mime: string): Promise<string | null> {
    if (!this.deps.audio) return null;
    try {
      const text = (await this.deps.audio.transcribe(data, name, mime)).trim();
      return text ? text.slice(0, TRANSCRIPT_LIMIT) : null;
    } catch (error) {
      this.deps.logger.warn({ err: error }, 'Не удалось расшифровать звук');
      return null;
    }
  }
}
