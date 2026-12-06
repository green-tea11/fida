import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { formatSse, openSse, type SseChannel } from '../../src/http/sse';

describe('SSE channel', () => {
  const apps: ReturnType<typeof Fastify>[] = [];
  afterEach(async () => {
    await Promise.all(apps.map((app) => app.close()));
    apps.length = 0;
  });

  it('formats events', () => {
    expect(formatSse('delta', { text: 'hi' })).toBe('event: delta\ndata: {"text":"hi"}\n\n');
  });

  it('streams events, pings and aborts when the client disconnects', async () => {
    let channel: SseChannel | null = null;
    let aborted: () => void = () => undefined;
    const abortedPromise = new Promise<void>((resolve) => {
      aborted = resolve;
    });
    const app = Fastify();
    apps.push(app);
    app.get('/stream', async (_request, reply) => {
      channel = openSse(reply, 20);
      channel.signal.addEventListener('abort', () => aborted());
      channel.send('start', { messageId: 'm1' });
    });
    const address = await app.listen({ port: 0, host: '127.0.0.1' });

    const controller = new AbortController();
    const response = await fetch(`${address}/stream`, { signal: controller.signal });
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const reader = response.body!.getReader();
    let received = '';
    while (!received.includes(': ping')) {
      const { value } = await reader.read();
      received += new TextDecoder().decode(value);
    }
    expect(received).toContain('event: start');
    controller.abort();
    await abortedPromise;
    expect(channel!.isOpen()).toBe(false);
    channel!.send('delta', { text: 'ignored' });
    channel!.close();
  });

  it('closes cleanly from the server side', async () => {
    const app = Fastify();
    apps.push(app);
    app.get('/stream', async (_request, reply) => {
      const channel = openSse(reply);
      channel.send('done', { ok: true });
      channel.close();
      channel.close();
      expect(channel.signal.aborted).toBe(false);
    });
    const address = await app.listen({ port: 0, host: '127.0.0.1' });
    const body = await (await fetch(`${address}/stream`)).text();
    expect(body).toBe('event: done\ndata: {"ok":true}\n\n');
  });
});
