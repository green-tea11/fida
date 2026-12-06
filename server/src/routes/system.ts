import type { FastifyInstance } from 'fastify';
import { ok } from '../http/common';
import { registrationOpen } from './auth';
import type { Services } from '../services';

export const SERVER_VERSION = '2.0.0';

export function systemRoutes(app: FastifyInstance, services: Services): void {
  const { config, ai } = services;

  app.get('/health', async () => ({ ok: true, version: SERVER_VERSION, provider: config.llmProvider }));

  app.get('/api/config', async () =>
    ok({
      appName: config.appName,
      provider: config.llmProvider,
      features: {
        webSearch: ai.chat !== null,
        imageGeneration: ai.images !== null,
        vision: ai.chat?.supportsVision ?? false,
        transcription: ai.audio !== null,
        speech: Boolean(ai.audio?.speak),
        video: services.video !== null,
      },
      chatModel: ai.chat?.model ?? config.chatModel,
      registration: registrationOpen(services),
    }),
  );
}
