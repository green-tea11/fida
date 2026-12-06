import { Platform } from 'react-native';
import Constants from 'expo-constants';
import { DEFAULT_SERVER_PORT } from '../config/app';
import { webServerUrl } from './serverUrl';
import { secureStorage, storage } from '../lib/storage';
import { withTimeout } from './timeouts';

const TOKEN_KEY = 'auth.token';
const SERVER_KEY = 'server.url';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Изменяемое состояние клиента держим в одном месте: адрес сервера и токен. */
const session: { baseUrl: string; token: string | null; onUnauthorized: (() => void) | null } = {
  baseUrl: '',
  token: null,
  onUnauthorized: null,
};

/**
 * Адрес сервера по умолчанию: тот же компьютер, где запущен Metro (Expo Go знает его IP),
 * порт 8787. Так телефон в той же Wi-Fi сети находит сервер без настройки.
 * В браузере — см. webServerUrl: страница с самого сервера обращается к нему же.
 */
export function detectServerUrl(): string {
  if (Platform.OS === 'web' && typeof window !== 'undefined') return webServerUrl(window.location);
  const hostUri = Constants.expoConfig?.hostUri ?? '';
  const host = hostUri.split(':')[0];
  return host ? `http://${host}:${DEFAULT_SERVER_PORT}` : `http://localhost:${DEFAULT_SERVER_PORT}`;
}

export const normalizeServerUrl = (value: string): string => {
  const trimmed = value.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  return /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
};

export async function initClient(): Promise<void> {
  const [savedUrl, token] = await Promise.all([storage.get(SERVER_KEY), secureStorage.get(TOKEN_KEY)]);
  session.baseUrl = savedUrl ? normalizeServerUrl(savedUrl) : detectServerUrl();
  session.token = token;
}

export const getServerUrl = () => session.baseUrl;
export const getToken = () => session.token;
export const isCustomServer = async () => Boolean(await storage.get(SERVER_KEY));

export async function setServerUrl(url: string | null): Promise<void> {
  if (url) {
    session.baseUrl = normalizeServerUrl(url);
    await storage.set(SERVER_KEY, session.baseUrl);
  } else {
    session.baseUrl = detectServerUrl();
    await storage.remove(SERVER_KEY);
  }
}

export async function setToken(token: string | null): Promise<void> {
  session.token = token;
  if (token) await secureStorage.set(TOKEN_KEY, token);
  else await secureStorage.remove(TOKEN_KEY);
}

export const setUnauthorizedHandler = (handler: (() => void) | null) => {
  session.onUnauthorized = handler;
};

/** Сессия истекла или отозвана: выходим из аккаунта (если токен вообще был). */
export const reportStatus = (status: number) => {
  if (status === 401 && session.token) session.onUnauthorized?.();
};

/** Сервер отдаёт ссылки на файлы относительными (/files/…): дописываем адрес сервера. */
export const absoluteUrl = (url: string): string => (/^https?:|^data:|^blob:|^file:/.test(url) ? url : `${session.baseUrl}${url}`);

export const authHeaders = (): Record<string, string> =>
  session.token ? { Authorization: `Bearer ${session.token}` } : {};

const NETWORK_MESSAGE = 'Сервер недоступен. Проверьте, что он запущен и адрес указан верно.';

async function parseError(response: Response): Promise<ApiError> {
  try {
    const body = (await response.json()) as { error?: { code?: string; message?: string } };
    return new ApiError(response.status, body.error?.code ?? 'internal', body.error?.message ?? `Ошибка ${response.status}`);
  } catch {
    return new ApiError(response.status, 'internal', `Ошибка ${response.status}`);
  }
}

const REQUEST_TIMEOUT_MS = 30_000;
const TIMEOUT_MESSAGE = 'Сервер не ответил вовремя. Попробуйте ещё раз.';

/** Обычный JSON-запрос с лимитом ожидания; загрузки файлов и потоки идут другим путём и лимита не имеют. */
export async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  signal?: AbortSignal,
  timeoutMs: number = REQUEST_TIMEOUT_MS,
): Promise<T> {
  const guard = withTimeout(signal, timeoutMs);
  try {
    return await send<T>(method, path, body, guard.signal);
  } catch (error) {
    if (guard.timedOut()) throw new ApiError(0, 'timeout', TIMEOUT_MESSAGE);
    throw error;
  } finally {
    guard.dispose();
  }
}

async function send<T>(method: string, path: string, body: unknown, signal: AbortSignal): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${session.baseUrl}${path}`, {
      method,
      headers: { ...authHeaders(), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error;
    throw new ApiError(0, 'network', NETWORK_MESSAGE);
  }
  reportStatus(response.status);
  if (!response.ok) throw await parseError(response);
  if (response.status === 204) return undefined as T;
  const json = (await response.json()) as { data: T };
  return json.data;
}

export interface UploadFile {
  uri: string;
  name: string;
  mimeType: string;
  /** На вебе пикеры отдают сам File — его и отправляем. */
  file?: Blob | null;
}

export async function upload<T>(path: string, file: UploadFile, fields: Record<string, string> = {}): Promise<T> {
  const form = new FormData();
  Object.entries(fields).forEach(([key, value]) => form.append(key, value));
  if (Platform.OS === 'web') {
    const blob = file.file ?? (await (await fetch(file.uri)).blob());
    form.append('file', blob, file.name);
  } else {
    // React Native принимает объект {uri, name, type} как файл в multipart
    form.append('file', { uri: file.uri, name: file.name, type: file.mimeType } as unknown as Blob);
  }
  let response: Response;
  try {
    response = await fetch(`${session.baseUrl}${path}`, { method: 'POST', headers: authHeaders(), body: form });
  } catch {
    throw new ApiError(0, 'network', NETWORK_MESSAGE);
  }
  reportStatus(response.status);
  if (!response.ok) throw await parseError(response);
  const json = (await response.json()) as { data: T };
  return json.data;
}

export const errorMessage = (error: unknown): string => {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return 'Что-то пошло не так';
};
