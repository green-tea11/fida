import { LogController, type FastifyReply, type FastifyRequest } from 'fastify';
import { redactUrl } from '../logger';

/**
 * One line per request instead of Fastify's default pair, with signed-link parameters
 * (`sig`, `exp`) hidden, so log files never contain a working file URL.
 */
export class RedactedRequestLog extends LogController {
  override incomingRequest(): void {}

  override requestCompleted(error: Error | null | undefined, request: FastifyRequest, reply: FastifyReply): void {
    const entry = {
      method: request.method,
      url: redactUrl(request.url),
      statusCode: reply.statusCode,
      ms: Math.round(reply.elapsedTime),
    };
    if (error) reply.log.error({ ...entry, err: error }, 'Запрос завершился ошибкой');
    else reply.log.info(entry, 'Запрос обработан');
  }
}
