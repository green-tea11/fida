import { errorMessage } from '../errors';

export interface ModelInfo {
  provider: string;
  model: string;
}

const CONNECTION = /connection error|fetch failed|ECONNREFUSED|ECONNRESET|ENOTFOUND|socket hang up|network/i;

function statusOf(error: unknown): number | null {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === 'number' ? status : null;
}

function ollamaMessage(status: number | null, connection: boolean, model: string): string | null {
  if (connection) {
    return 'Локальная модель недоступна: сервер не может связаться с Ollama. Запустите её (приложение Ollama или «ollama serve») и повторите.';
  }
  if (status === 404) return `В Ollama нет модели ${model}. Скачайте её командой «ollama pull ${model}» и повторите.`;
  return null;
}

function openRouterMessage(status: number | null, connection: boolean, model: string): string | null {
  if (connection) return 'Не удалось связаться с OpenRouter. Проверьте интернет на компьютере с сервером и повторите.';
  if (status === 401) return 'OpenRouter отклонил ключ. Проверьте OPENROUTER_API_KEY в server/.env и перезапустите сервер.';
  if (status === 402) return 'На балансе OpenRouter закончились средства. Пополните баланс на openrouter.ai или смените ключ.';
  if (status === 404) return `OpenRouter не нашёл модель ${model}. Проверьте OPENROUTER_CHAT_MODEL в server/.env.`;
  if (status === 429) return 'OpenRouter: слишком много запросов подряд. Подождите минуту и повторите.';
  return null;
}

function openAiMessage(status: number | null, connection: boolean): string | null {
  if (connection) return 'Не удалось связаться с OpenAI. Проверьте интернет на компьютере с сервером и повторите.';
  if (status === 401) return 'OpenAI отклонил ключ. Проверьте OPENAI_API_KEY в server/.env и перезапустите сервер.';
  if (status === 429) return 'OpenAI: превышен лимит запросов или закончился баланс. Подождите минуту или проверьте баланс аккаунта.';
  return null;
}

/**
 * What the user reads when the model fails: typical failures (Ollama not running, model not
 * downloaded, key rejected, balance used up) get a plain Russian explanation of what to do.
 */
export function modelErrorMessage(error: unknown, { provider, model }: ModelInfo): string {
  const text = errorMessage(error);
  const status = statusOf(error);
  const connection = status === null && CONNECTION.test(text);
  const explained =
    provider === 'ollama'
      ? ollamaMessage(status, connection, model)
      : provider === 'openrouter'
        ? openRouterMessage(status, connection, model)
        : openAiMessage(status, connection);
  return explained ?? `Модель не ответила: ${text}`;
}
