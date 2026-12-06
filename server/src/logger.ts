import pino, { type DestinationStream, type Level, type Logger } from 'pino';

export type LogLevel = Level | 'silent';

const SECRET_QUERY = /([?&](?:sig|exp)=)[^&#]*/gi;

/** Hides signed-link parameters, so a log never holds a working file URL. */
export function redactUrl(url: string): string {
  return url.replace(SECRET_QUERY, '$1[скрыто]');
}

function requestSummary(request: { method?: unknown; url?: unknown }): { method: string; url: string } {
  return { method: String(request.method ?? ''), url: redactUrl(String(request.url ?? '')) };
}

/** The server logger; `destination` lets tests capture output. */
export function createLogger(level: LogLevel, destination?: DestinationStream, name = 'fida'): Logger {
  const options = { level, name, serializers: { req: requestSummary } };
  return destination ? pino(options, destination) : pino(options);
}
