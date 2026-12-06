import OpenAI from 'openai';
import type { Config, OpenRouterReasoning } from '../config';
import { convertVoice } from '../media/audio';
import { ChatCompletionsProvider } from './chat-completions';
import { createOpenRouterAudio, createOpenRouterImages } from './openrouter';
import { OpenAiResponsesProvider } from './openai-responses';
import { createOpenAiAudio, createOpenAiImages, OpenAiCompatibleEmbedder } from './services';
import type { AudioService, ChatProvider, Embedder, ImageService } from './types';

export interface AiExtras {
  /** ffmpeg binary: OpenRouter voice needs it to turn recordings into mp3. */
  ffmpeg?: string | null;
}

export interface AiServices {
  chat: ChatProvider | null;
  embedder: Embedder | null;
  audio: AudioService | null;
  images: ImageService | null;
}

function openAiClient(config: Config): OpenAI | null {
  if (!config.openaiApiKey) return null;
  return new OpenAI({
    apiKey: config.openaiApiKey,
    ...(config.openaiBaseUrl ? { baseURL: config.openaiBaseUrl } : {}),
    maxRetries: 2,
    timeout: 120_000,
  });
}

function openRouterClient(config: Config): OpenAI | null {
  if (!config.openrouterApiKey) return null;
  return new OpenAI({
    apiKey: config.openrouterApiKey,
    baseURL: config.openrouterBaseUrl,
    // OpenRouter shows the app name in its activity log; nothing about the user is sent here
    defaultHeaders: { 'X-Title': config.appName },
    maxRetries: 2,
    timeout: 120_000,
  });
}

/** OpenRouter's switch for the model's thinking: off answers fastest and cheapest. */
function reasoningExtras(level: OpenRouterReasoning): Record<string, unknown> {
  return level === 'off' ? { reasoning: { enabled: false } } : { reasoning: { effort: level } };
}

function ollamaClient(config: Config): OpenAI {
  return new OpenAI({ apiKey: 'ollama', baseURL: `${config.ollamaBaseUrl}/v1`, maxRetries: 1, timeout: 300_000 });
}

function createChat(config: Config, openai: OpenAI | null, openrouter: OpenAI | null): ChatProvider | null {
  if (config.llmProvider === 'openrouter') {
    if (!openrouter) return null;
    return new ChatCompletionsProvider({
      client: openrouter,
      model: config.openrouterChatModel,
      lightModel: config.openrouterLightModel,
      name: 'openrouter',
      supportsVision: config.openrouterVision,
      requestExtras: reasoningExtras(config.openrouterReasoning),
      completeExtras: reasoningExtras('off'),
      // some models (GLM, for one) cannot answer with reasoning off: they get the lightest thinking instead
      reasoningFallback: reasoningExtras(config.openrouterReasoning === 'off' ? 'low' : config.openrouterReasoning),
    });
  }
  if (config.llmProvider === 'openai') {
    if (!openai) return null;
    return new OpenAiResponsesProvider({
      client: openai,
      model: config.chatModel,
      lightModel: config.lightModel,
      reasoningEffort: config.reasoningEffort,
    });
  }
  return new ChatCompletionsProvider({
    client: ollamaClient(config),
    model: config.ollamaChatModel,
    name: 'ollama',
    supportsVision: config.ollamaVision,
  });
}

function createEmbedder(config: Config, openai: OpenAI | null, openrouter: OpenAI | null): Embedder | null {
  if (config.embeddingProvider === 'openrouter') {
    return openrouter ? new OpenAiCompatibleEmbedder(openrouter, config.openrouterEmbeddingModel) : null;
  }
  if (config.embeddingProvider === 'openai') {
    return openai ? new OpenAiCompatibleEmbedder(openai, config.embeddingModel) : null;
  }
  return new OpenAiCompatibleEmbedder(ollamaClient(config), config.ollamaEmbeddingModel);
}

function createAudio(config: Config, openai: OpenAI | null, openrouter: OpenAI | null, ffmpeg: string | null): AudioService | null {
  if (openai) {
    return createOpenAiAudio({
      client: openai,
      transcribeModel: config.transcribeModel,
      speechModel: config.speechModel,
      defaultVoice: config.speechVoice,
    });
  }
  if (config.llmProvider !== 'openrouter' || !openrouter || !ffmpeg) return null;
  return createOpenRouterAudio({
    client: openrouter,
    model: config.openrouterAudioModel,
    convert: (audio, extension) => convertVoice(ffmpeg, audio, extension),
    speech: config.openrouterSpeechModel ? { model: config.openrouterSpeechModel, voice: config.openrouterSpeechVoice } : null,
  });
}

function createImages(config: Config, openai: OpenAI | null, openrouter: OpenAI | null): ImageService | null {
  if (openai) return createOpenAiImages(openai, config.imageModel);
  if (config.llmProvider !== 'openrouter' || !openrouter || !config.openrouterImageModel) return null;
  return createOpenRouterImages(openrouter, config.openrouterImageModel);
}

/** Builds all AI services from configuration; features without credentials come back as null. */
export function createAiServices(config: Config, extras: AiExtras = {}): AiServices {
  const openai = openAiClient(config);
  const openrouter = openRouterClient(config);
  return {
    chat: createChat(config, openai, openrouter),
    embedder: createEmbedder(config, openai, openrouter),
    audio: createAudio(config, openai, openrouter, extras.ffmpeg ?? null),
    images: createImages(config, openai, openrouter),
  };
}
