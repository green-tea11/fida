import { DEFAULT_SERVER_PORT } from '../config/app';

/** Порты, на которых веб-версию отдаёт Metro во время разработки, а не сам сервер. */
const DEV_PORTS = new Set(['8081', '19006']);

export interface PageLocation {
  protocol: string;
  hostname: string;
  port: string;
  origin: string;
}

/**
 * Адрес сервера для веб-версии. Открыта из Metro — сервер рядом, на порту 8787. Открыта с самого
 * сервера (по локальной сети или через туннель для партнёра) — тот же адрес, откуда пришла страница.
 */
export function webServerUrl(location: PageLocation): string {
  if (DEV_PORTS.has(location.port)) return `${location.protocol}//${location.hostname}:${DEFAULT_SERVER_PORT}`;
  return location.origin;
}
