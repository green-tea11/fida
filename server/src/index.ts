import { buildApp } from './app';
import { loadConfig, loadDotEnv } from './config';
import { createServices } from './services';

/** После этого срока сервер завершается принудительно, что бы ни висело. */
const SHUTDOWN_DEADLINE_MS = 10_000;

async function main(): Promise<void> {
  loadDotEnv();
  const config = loadConfig();
  const services = await createServices(config);
  const app = await buildApp(services);
  const { logger } = services;

  let stopping = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (stopping) {
      logger.warn({ signal }, 'Повторный сигнал: завершаю немедленно');
      process.exit(1);
    }
    stopping = true;
    logger.info({ signal }, 'Останавливаю сервер');
    // потоки ответов и запущенные задачи прерываются, иначе close() ждал бы их без срока
    services.shutdown.abort();
    const deadline = setTimeout(() => {
      logger.error({ ms: SHUTDOWN_DEADLINE_MS }, 'Остановка не уложилась в срок: завершаю принудительно');
      process.exit(1);
    }, SHUTDOWN_DEADLINE_MS);
    deadline.unref();
    await app.close();
    await services.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  services.tasks.start();
  await app.listen({ port: config.port, host: config.host });
  logger.info(
    {
      provider: config.llmProvider,
      model: services.ai.chat?.model ?? null,
      embeddings: services.ai.embedder?.model ?? null,
      video: services.video !== null,
      dataDir: config.dataDir,
    },
    `${config.appName} слушает http://${config.host}:${config.port}`,
  );
}

main().catch((error: unknown) => {
  process.stderr.write(`Не удалось запустить сервер: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
  process.exit(1);
});
