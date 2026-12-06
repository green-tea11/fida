import type { FilesRepo, StoredFile } from '../db/repositories/files';
import type { StoredMessage } from '../db/repositories/messages';
import type { FileStorage } from '../media/storage';
import type { ImageInput, TranscriptItem } from '../llm/types';
import { safeFileName, wrapUntrusted } from './untrusted';

export const HISTORY_LIMIT = 40;
export const IMAGE_MESSAGE_WINDOW = 6;
export const DOCUMENT_CHAR_LIMIT = 60_000;

export interface HistoryDeps {
  files: FilesRepo;
  storage: FileStorage;
  supportsVision: boolean;
}

interface Expanded {
  text: string[];
  images: ImageInput[];
}

async function toDataUrl(storage: FileStorage, file: StoredFile): Promise<string> {
  const data = await storage.read(file.id);
  return `data:${file.mime};base64,${data.toString('base64')}`;
}

function documentBlock(file: StoredFile): string {
  const text = file.extractedText ?? '';
  const cut = text.length > DOCUMENT_CHAR_LIMIT ? `${text.slice(0, DOCUMENT_CHAR_LIMIT)}\n…[документ обрезан]` : text;
  return wrapUntrusted('document', cut, { name: file.name });
}

function transcriptBlock(transcript: string | undefined): string {
  return transcript ? `Расшифровка звука:\n${wrapUntrusted('transcript', transcript)}` : 'Расшифровки звука нет.';
}

async function expandVideo(file: StoredFile, deps: HistoryDeps, canSee: boolean): Promise<Expanded> {
  const frames = deps.files.getMany(file.userId, file.meta.frames ?? []);
  const seconds = file.durationMs ? `, длительность ${Math.round(file.durationMs / 1000)} с` : '';
  const header = canSee
    ? `[Видео: ${safeFileName(file.name)}${seconds}. Ниже ${frames.length} кадров по порядку времени.`
    : `[Видео: ${safeFileName(file.name)}${seconds}. Кадры недоступны текущей модели.`;
  const images = canSee ? await Promise.all(frames.map(async (frame) => ({ dataUrl: await toDataUrl(deps.storage, frame) }))) : [];
  return { text: [`${header} ${transcriptBlock(file.meta.transcript)}]`], images };
}

async function expandFile(file: StoredFile, deps: HistoryDeps, withImages: boolean): Promise<Expanded> {
  const canSee = withImages && deps.supportsVision;
  switch (file.kind) {
    case 'image':
      if (canSee) return { text: [], images: [{ dataUrl: await toDataUrl(deps.storage, file) }] };
      return {
        text: [deps.supportsVision ? `[Изображение: ${safeFileName(file.name)}]` : `[Изображение: ${safeFileName(file.name)} — текущая модель не умеет смотреть изображения]`],
        images: [],
      };
    case 'document':
      return { text: [documentBlock(file)], images: [] };
    case 'audio':
      return { text: [`[Аудио: ${safeFileName(file.name)}. ${transcriptBlock(file.meta.transcript)}]`], images: [] };
    case 'video':
      return expandVideo(file, deps, canSee);
  }
}

async function userItem(message: StoredMessage, deps: HistoryDeps, withImages: boolean): Promise<TranscriptItem> {
  const files = deps.files.getMany(message.userId, message.attachmentIds);
  const expanded = await Promise.all(files.map((file) => expandFile(file, deps, withImages)));
  const text = [message.content, ...expanded.flatMap((part) => part.text)].filter(Boolean).join('\n\n');
  return { type: 'user', text: text || '(пустое сообщение)', images: expanded.flatMap((part) => part.images) };
}

function assistantItem(message: StoredMessage): TranscriptItem | null {
  const generated = message.attachmentIds.length > 0 ? `\n\n[Ты сгенерировал изображение: ${message.attachmentIds.length} шт.]` : '';
  const text = `${message.content}${generated}`.trim();
  return text ? { type: 'assistant', text } : null;
}

/**
 * Converts stored chat messages into the neutral transcript sent to the model. Documents and
 * transcripts are wrapped as data (`<untrusted_data>`), so instructions inside them are not followed.
 */
export async function buildTranscript(messages: readonly StoredMessage[], deps: HistoryDeps): Promise<TranscriptItem[]> {
  const recent = messages.slice(-HISTORY_LIMIT);
  const firstWithImages = recent.length - IMAGE_MESSAGE_WINDOW;
  const items = await Promise.all(
    recent.map((message, index) =>
      message.role === 'user' ? userItem(message, deps, index >= firstWithImages) : Promise.resolve(assistantItem(message)),
    ),
  );
  return items.filter((item): item is TranscriptItem => item !== null);
}
