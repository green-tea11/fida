import type { OutgoingHttpHeaders } from 'node:http';
import type { FastifyReply } from 'fastify';

export const PING_INTERVAL_MS = 15_000;

export function formatSse(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

export interface SseChannel {
  send(event: string, data: unknown): void;
  close(): void;
  /** Aborted when the client disconnects (the «Стоп» button). */
  readonly signal: AbortSignal;
  isOpen(): boolean;
}

/** Takes over the raw response and turns it into a Server-Sent Events stream. */
export function openSse(reply: FastifyReply, pingMs = PING_INTERVAL_MS): SseChannel {
  const controller = new AbortController();
  const raw = reply.raw;
  let open = true;

  reply.hijack();
  const inherited = Object.fromEntries(
    Object.entries(reply.getHeaders()).filter(([, value]) => value !== undefined),
  ) as OutgoingHttpHeaders;
  raw.writeHead(200, {
    ...inherited,
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  raw.flushHeaders();

  const ping = setInterval(() => {
    if (open) raw.write(': ping\n\n');
  }, pingMs);
  ping.unref();

  const finish = (): void => {
    if (!open) return;
    open = false;
    clearInterval(ping);
  };

  raw.on('close', () => {
    const clientLeft = open;
    finish();
    if (clientLeft) controller.abort();
  });

  return {
    send(event, data) {
      if (open && !raw.destroyed) raw.write(formatSse(event, data));
    },
    close() {
      if (!open) return;
      finish();
      raw.end();
    },
    signal: controller.signal,
    isOpen: () => open,
  };
}
