import { existsSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { isValidTimezone } from './util/common';

const providerChoice = z.enum(['auto', 'openai', 'openrouter', 'ollama']);
const booleanFlag = z
  .enum(['true', 'false', '1', '0', 'yes', 'no'])
  .transform((value) => value === 'true' || value === '1' || value === 'yes');

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  /** Only this computer by default; 0.0.0.0 opens the server to the home network (a phone with Expo Go). */
  HOST: z.string().default('127.0.0.1'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  APP_NAME: z.string().min(1).default('Fida'),
  DATA_DIR: z.string().default('./data'),
  DEFAULT_TIMEZONE: z.string().refine(isValidTimezone, 'неизвестный часовой пояс (пример: Asia/Almaty)').default('Asia/Almaty'),

  LLM_PROVIDER: providerChoice.default('auto'),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_BASE_URL: z.string().url().optional(),
  CHAT_MODEL: z.string().default('gpt-6.1-terra'),
  LIGHT_MODEL: z.string().default('gpt-6-luna'),
  REASONING_EFFORT: z.enum(['none', 'minimal', 'low', 'medium', 'high']).default('low'),

  EMBEDDING_PROVIDER: providerChoice.default('auto'),
  EMBEDDING_MODEL: z.string().default('text-embedding-3-small'),
  TRANSCRIBE_MODEL: z.string().default('gpt-transcribe'),
  SPEECH_MODEL: z.string().default('gpt-audio-1.5'),
  SPEECH_VOICE: z.string().default('alloy'),
  IMAGE_MODEL: z.string().default('gpt-image-2.6-flare'),

  OPENROUTER_API_KEY: z.string().optional(),
  OPENROUTER_BASE_URL: z.string().url().default('https://openrouter.ai/api/v1'),
  OPENROUTER_CHAT_MODEL: z.string().default('deepseek/deepseek-v4.1-flash'),
  OPENROUTER_LIGHT_MODEL: z.string().optional(),
  OPENROUTER_EMBEDDING_MODEL: z.string().default('qwen/qwen3-embedding-8b'),
  OPENROUTER_VISION: booleanFlag.default(true),
  OPENROUTER_REASONING: z.enum(['off', 'low', 'medium', 'high']).default('off'),
  OPENROUTER_AUDIO_MODEL: z.string().default('google/gemini-3.1-flash-lite'),
  OPENROUTER_SPEECH_MODEL: z.string().default('microsoft/mai-voice-2.1-flash'),
  OPENROUTER_SPEECH_VOICE: z.string().default('ru-RU-Masha:MAI-Voice-2.1-Flash'),
  OPENROUTER_IMAGE_MODEL: z.string().default('google/gemini-3.1-flash-lite-image'),

  OLLAMA_BASE_URL: z.string().url().default('http://localhost:11434'),
  OLLAMA_CHAT_MODEL: z.string().default('qwen2.5:14b'),
  OLLAMA_EMBEDDING_MODEL: z.string().default('bge-m3'),
  OLLAMA_VISION: booleanFlag.default(false),

  FILE_SIGNING_SECRET: z.string().min(16).optional(),
  FFMPEG_PATH: z.string().optional(),
  /** Closed by default: only the very first account can be created on an empty server. */
  ALLOW_REGISTRATION: booleanFlag.default(false),
  /** Other sites allowed to call the API from a browser, comma-separated (the Expo dev server on localhost is always allowed). */
  CORS_ORIGINS: z.string().default(''),
  /** The built web app (npx expo export -p web); served on the same address as the API when present. */
  WEB_DIR: z.string().default('../CourseApp/dist'),
});

export type ProviderName = 'openai' | 'openrouter' | 'ollama';
export type OpenRouterReasoning = z.infer<typeof envSchema>['OPENROUTER_REASONING'];

export interface Config {
  port: number;
  host: string;
  logLevel: z.infer<typeof envSchema>['LOG_LEVEL'];
  appName: string;
  dataDir: string;
  defaultTimezone: string;
  llmProvider: ProviderName;
  embeddingProvider: ProviderName;
  openaiApiKey: string | null;
  openaiBaseUrl: string | null;
  chatModel: string;
  lightModel: string;
  reasoningEffort: z.infer<typeof envSchema>['REASONING_EFFORT'];
  embeddingModel: string;
  transcribeModel: string;
  speechModel: string;
  speechVoice: string;
  imageModel: string;
  openrouterApiKey: string | null;
  openrouterBaseUrl: string;
  openrouterChatModel: string;
  /** Model for chat titles; the chat model when not set. */
  openrouterLightModel: string;
  openrouterEmbeddingModel: string;
  openrouterVision: boolean;
  /** How much the model thinks before answering: off is fastest and cheapest. */
  openrouterReasoning: OpenRouterReasoning;
  /** Audio-capable chat model that writes down speech (dictation and voice mode). */
  openrouterAudioModel: string;
  /** Speech model that reads answers aloud (/audio/speech); null when switched off («off») — the phone voice reads them. */
  openrouterSpeechModel: string | null;
  openrouterSpeechVoice: string;
  /** Image model for generate_image; null when switched off («off»). */
  openrouterImageModel: string | null;
  ollamaBaseUrl: string;
  ollamaChatModel: string;
  ollamaEmbeddingModel: string;
  ollamaVision: boolean;
  fileSigningSecret: string | null;
  ffmpegPath: string | null;
  /** When false, only existing accounts can log in (a private server). */
  allowRegistration: boolean;
  /** Browser origins allowed to call the API besides localhost (CORS_ORIGINS). */
  corsOrigins: string[];
  /** Folder of the built web app; ignored when it has no index.html. */
  webDir: string;
}

/** Loads `.env` from the working directory when present (Node ≥ 20.12). */
export function loadDotEnv(file = '.env'): void {
  if (existsSync(file)) {
    process.loadEnvFile(file);
  }
}

/** «auto»: OpenAI if its key is set, otherwise OpenRouter if its key is set, otherwise local Ollama. */
function resolveProvider(choice: 'auto' | ProviderName, keys: { openai: boolean; openrouter: boolean }): ProviderName {
  if (choice !== 'auto') return choice;
  if (keys.openai) return 'openai';
  return keys.openrouter ? 'openrouter' : 'ollama';
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const cleaned = Object.fromEntries(
    Object.entries(env).filter(([, value]) => value !== undefined && value !== ''),
  );
  const parsed = envSchema.safeParse(cleaned);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
    throw new Error(`Неверная конфигурация окружения:\n${details.join('\n')}`);
  }
  const e = parsed.data;
  const openaiApiKey = e.OPENAI_API_KEY?.trim() || null;
  const openrouterApiKey = e.OPENROUTER_API_KEY?.trim() || null;
  const keys = { openai: openaiApiKey !== null, openrouter: openrouterApiKey !== null };
  return {
    port: e.PORT,
    host: e.HOST,
    logLevel: e.LOG_LEVEL,
    appName: e.APP_NAME,
    dataDir: path.resolve(e.DATA_DIR),
    defaultTimezone: e.DEFAULT_TIMEZONE,
    llmProvider: resolveProvider(e.LLM_PROVIDER, keys),
    embeddingProvider: resolveProvider(e.EMBEDDING_PROVIDER, keys),
    openaiApiKey,
    openaiBaseUrl: e.OPENAI_BASE_URL ?? null,
    chatModel: e.CHAT_MODEL,
    lightModel: e.LIGHT_MODEL,
    reasoningEffort: e.REASONING_EFFORT,
    embeddingModel: e.EMBEDDING_MODEL,
    transcribeModel: e.TRANSCRIBE_MODEL,
    speechModel: e.SPEECH_MODEL,
    speechVoice: e.SPEECH_VOICE,
    imageModel: e.IMAGE_MODEL,
    openrouterApiKey,
    openrouterBaseUrl: e.OPENROUTER_BASE_URL.replace(/\/+$/, ''),
    openrouterChatModel: e.OPENROUTER_CHAT_MODEL,
    openrouterLightModel: e.OPENROUTER_LIGHT_MODEL ?? e.OPENROUTER_CHAT_MODEL,
    openrouterEmbeddingModel: e.OPENROUTER_EMBEDDING_MODEL,
    openrouterVision: e.OPENROUTER_VISION,
    openrouterReasoning: e.OPENROUTER_REASONING,
    openrouterAudioModel: e.OPENROUTER_AUDIO_MODEL,
    openrouterSpeechModel: e.OPENROUTER_SPEECH_MODEL.trim().toLowerCase() === 'off' ? null : e.OPENROUTER_SPEECH_MODEL,
    openrouterSpeechVoice: e.OPENROUTER_SPEECH_VOICE,
    openrouterImageModel: e.OPENROUTER_IMAGE_MODEL.trim().toLowerCase() === 'off' ? null : e.OPENROUTER_IMAGE_MODEL,
    ollamaBaseUrl: e.OLLAMA_BASE_URL.replace(/\/+$/, ''),
    ollamaChatModel: e.OLLAMA_CHAT_MODEL,
    ollamaEmbeddingModel: e.OLLAMA_EMBEDDING_MODEL,
    ollamaVision: e.OLLAMA_VISION,
    fileSigningSecret: e.FILE_SIGNING_SECRET ?? null,
    ffmpegPath: e.FFMPEG_PATH ?? null,
    allowRegistration: e.ALLOW_REGISTRATION,
    corsOrigins: e.CORS_ORIGINS.split(',')
      .map((origin) => origin.trim().replace(/\/+$/, ''))
      .filter(Boolean),
    webDir: path.resolve(e.WEB_DIR),
  };
}
