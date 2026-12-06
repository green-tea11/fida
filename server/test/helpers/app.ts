import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type { Logger } from 'pino';
import { buildApp } from '../../src/app';
import { loadConfig } from '../../src/config';
import type { AiServices } from '../../src/llm/factory';
import type { VideoProcessor } from '../../src/media/video';
import { createServices, type Services } from '../../src/services';
import type { FetchedPage } from '../../src/web/fetch-page';
import { FakeEmbedder, FakeProvider, fakeImages, fakeWebSearch, silentLogger } from './fakes';

export interface TestContext {
  app: FastifyInstance;
  services: Services;
  provider: FakeProvider;
  close(): Promise<void>;
}

export interface TestOptions {
  provider?: FakeProvider;
  ai?: Partial<AiServices>;
  video?: VideoProcessor | null;
  env?: Record<string, string>;
  logger?: Logger;
}

const fakePage = async (url: string): Promise<FetchedPage> => ({ url, title: 'Страница', text: 'Текст страницы про тенге.' });

export async function createTestApp(options: TestOptions = {}): Promise<TestContext> {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'fida-test-'));
  const config = loadConfig({
    DATA_DIR: dataDir,
    LLM_PROVIDER: 'ollama',
    LOG_LEVEL: 'silent',
    FILE_SIGNING_SECRET: 'test-secret-test-secret-test-secret',
    // tests must not depend on whether CourseApp/dist happens to be built on this machine
    WEB_DIR: path.join(dataDir, 'no-web-app'),
    // tests create many accounts; the closed default is covered in security.test.ts
    ALLOW_REGISTRATION: 'true',
    ...options.env,
  });
  const provider = options.provider ?? new FakeProvider();
  const services = await createServices(config, {
    ai: { chat: provider, embedder: new FakeEmbedder(), audio: null, images: fakeImages, ...options.ai },
    logger: options.logger ?? silentLogger,
    video: options.video === undefined ? null : options.video,
    webSearch: fakeWebSearch,
    fetchPage: fakePage,
  });
  const app = await buildApp(services);
  await app.ready();
  return {
    app,
    services,
    provider,
    async close() {
      await app.close();
      await services.close();
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

export function json<T = Record<string, unknown>>(response: LightMyRequestResponse): T {
  return JSON.parse(response.body) as T;
}

let emailCounter = 0;

export async function register(app: FastifyInstance, name = 'Анна'): Promise<{ token: string; userId: string }> {
  emailCounter += 1;
  const response = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    payload: { name, email: `user${emailCounter}-${Date.now()}@example.com`, password: 'secret123' },
  });
  const body = json<{ data: { token: string; user: { id: string } } }>(response);
  return { token: body.data.token, userId: body.data.user.id };
}

export const auth = (token: string): Record<string, string> => ({ authorization: `Bearer ${token}` });

export interface SseEvent {
  event: string;
  data: Record<string, unknown>;
}

export function parseSse(body: string): SseEvent[] {
  return body
    .split('\n\n')
    .map((block) => block.trim())
    .filter((block) => block.startsWith('event:'))
    .map((block) => {
      const [eventLine = '', dataLine = ''] = block.split('\n');
      return { event: eventLine.slice('event: '.length), data: JSON.parse(dataLine.slice('data: '.length)) as Record<string, unknown> };
    });
}

/** Builds a multipart/form-data body with optional text fields and one `file` part. */
export function multipart(
  file: { name: string; mime: string; data: Buffer },
  fields: Record<string, string> = {},
): { payload: Buffer; headers: Record<string, string> } {
  const boundary = `----fida${Date.now()}`;
  const parts: Buffer[] = Object.entries(fields).map(([key, value]) =>
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`),
  );
  parts.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: ${file.mime}\r\n\r\n`,
    ),
    file.data,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  );
  return { payload: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}
