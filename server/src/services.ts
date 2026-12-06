import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Logger } from 'pino';
import { ChatLocks } from './agent/chat-locks';
import { ChatTurnService } from './agent/turn';
import type { PageFetcher } from './agent/tools';
import { COMPACT_READ_CHARS } from './agent/tools/chats';
import { UrlSigner } from './auth/tokens';
import type { Config } from './config';
import { Db } from './db/database';
import { databaseFile } from './db/file';
import { createRepos, type Repos } from './db/repositories';
import { createAiServices, type AiServices } from './llm/factory';
import { createLogger } from './logger';
import { FileStorage } from './media/storage';
import { UploadService } from './media/uploads';
import { resolveFfmpeg, VideoProcessor } from './media/video';
import { MessageIndexer } from './memory/chat-index';
import { ChatSearch } from './memory/chat-search';
import { Ingestor } from './rag/ingest';
import { HybridSearch } from './rag/search';
import { TaskService } from './scheduler/service';
import { Serializer } from './serialize';
import { systemClock, type Clock } from './util/common';
import { duckDuckGoSearch, type WebSearchFn } from './web/duckduckgo';
import { fetchPage } from './web/fetch-page';

export interface Services {
  config: Config;
  logger: Logger;
  clock: Clock;
  db: Db;
  repos: Repos;
  storage: FileStorage;
  signer: UrlSigner;
  serializer: Serializer;
  ai: AiServices;
  search: HybridSearch;
  ingestor: Ingestor;
  chatIndex: MessageIndexer;
  turns: ChatTurnService;
  tasks: TaskService;
  /** Один замок на чат для сообщений пользователя и запусков планировщика. */
  chatLocks: ChatLocks;
  /** Срабатывает при остановке сервера: прерывает потоки ответов и запущенные задачи. */
  shutdown: AbortController;
  video: VideoProcessor | null;
  uploads: UploadService;
  close(): Promise<void>;
}

export interface ServiceOverrides {
  ai?: Partial<AiServices>;
  clock?: Clock;
  logger?: Logger;
  webSearch?: WebSearchFn;
  fetchPage?: PageFetcher;
  /** `null` disables video; omitted means «find ffmpeg». */
  video?: VideoProcessor | null;
}

/** FILE_SIGNING_SECRET, or a random secret generated once and kept in DATA_DIR/secret.key. */
export function loadSigningSecret(config: Config): string {
  if (config.fileSigningSecret) return config.fileSigningSecret;
  const file = path.join(config.dataDir, 'secret.key');
  if (existsSync(file)) {
    const stored = readFileSync(file, 'utf8').trim();
    if (stored.length >= 32) return stored;
  }
  const secret = randomBytes(32).toString('hex');
  writeFileSync(file, secret, { mode: 0o600 });
  return secret;
}

function createVideo(override: VideoProcessor | null | undefined, ffmpeg: string | null, logger: Logger): VideoProcessor | null {
  if (override !== undefined) return override;
  if (!ffmpeg) logger.warn('ffmpeg не найден: загрузка видео отключена');
  return ffmpeg ? new VideoProcessor(ffmpeg) : null;
}

/** Wires every server component together; overrides are used by tests. */
export async function createServices(config: Config, overrides: ServiceOverrides = {}): Promise<Services> {
  mkdirSync(config.dataDir, { recursive: true });
  const logger = overrides.logger ?? createLogger(config.logLevel, undefined, config.appName.toLowerCase());
  const clock = overrides.clock ?? systemClock;
  const db = new Db(databaseFile(config.dataDir));
  const repos = createRepos(db, clock);
  const storage = new FileStorage(config.dataDir);
  const signer = new UrlSigner(loadSigningSecret(config));
  const serializer = new Serializer(repos, signer, clock);
  // ffmpeg serves video and, with OpenRouter, voice: look for it only when one of them needs it
  const needsFfmpeg = overrides.video === undefined || (config.llmProvider === 'openrouter' && overrides.ai?.audio === undefined);
  const ffmpeg = needsFfmpeg ? await resolveFfmpeg(config.ffmpegPath) : null;
  const ai: AiServices = { ...createAiServices(config, { ffmpeg }), ...overrides.ai };
  const search = new HybridSearch(repos.chunks, ai.embedder, logger);
  const ingestor = new Ingestor(repos, ai.embedder, logger);
  const chatSearch = new ChatSearch(repos, ai.embedder, logger);
  const chatIndex = new MessageIndexer(repos, ai.embedder, logger);
  const video = createVideo(overrides.video, ffmpeg, logger);
  const uploads = new UploadService({ repos, storage, audio: ai.audio, video, logger });

  let tasks: TaskService | null = null;
  const turns = new ChatTurnService({
    repos,
    chat: ai.chat,
    storage,
    serializer,
    appName: config.appName,
    sequentialTitles: config.llmProvider === 'ollama',
    chatIndex,
    clock,
    logger,
    tools: {
      repos,
      search,
      chatSearch,
      clock,
      // Ollama gives the model a 4096-token window: a whole old chat would push out the system prompt
      readChatChars: config.llmProvider === 'ollama' ? COMPACT_READ_CHARS : undefined,
      storage,
      images: ai.images,
      webSearch: overrides.webSearch ?? duckDuckGoSearch,
      fetchPage: overrides.fetchPage ?? ((url) => fetchPage(url)),
      tasks: () => {
        if (!tasks) throw new Error('Планировщик ещё не готов');
        return tasks;
      },
    },
  });
  const chatLocks = new ChatLocks();
  const shutdown = new AbortController();
  tasks = new TaskService({ repos, turns: () => turns, clock, logger, chatLocks, signal: shutdown.signal });

  const stale = repos.documents.failStale();
  if (stale > 0) logger.warn({ documents: stale }, 'Документы, прерванные перезапуском, помечены как ошибочные');
  repos.tasks.failStaleRuns();
  repos.sessions.deleteExpired(clock());
  // messages written before chat memory existed (or with another embedding model) get vectors in the background
  chatIndex.backfill();
  // document chunks left without vectors (embedder was down at upload) are embedded now and every 10 minutes
  ingestor.startReindexing();

  const taskService = tasks;
  return {
    config, logger, clock, db, repos, storage, signer, serializer, ai, search, ingestor, chatIndex, turns, video, uploads, chatLocks, shutdown,
    tasks: taskService,
    async close() {
      shutdown.abort();
      taskService.stop();
      chatIndex.stop();
      ingestor.stopReindexing();
      await Promise.allSettled([ingestor.whenIdle(), taskService.whenIdle(), chatIndex.whenIdle()]);
      db.close();
    },
  };
}
