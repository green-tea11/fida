/** Название продукта — меняется здесь и в server/.env (APP_NAME). */
export const APP_NAME = 'Fida';

/** Порт сервера по умолчанию (см. server/.env → PORT). */
export const DEFAULT_SERVER_PORT = 8787;

/** Лимиты, совпадающие с docs/API.md. */
export const LIMITS = {
  maxAttachments: 6,
  maxVideoSeconds: 60,
  minTaskIntervalMinutes: 15,
} as const;
