import { decodeEntities } from './html';
import { USER_AGENT } from './fetch-page';

export interface WebResult {
  title: string;
  url: string;
  snippet: string;
}

export type WebSearchFn = (query: string, signal?: AbortSignal) => Promise<WebResult[]>;

const stripTags = (html: string): string => decodeEntities(html.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();

/** DuckDuckGo wraps result links in a redirect; the real address is in `uddg`. */
export function unwrapDuckLink(href: string): string | null {
  try {
    const url = new URL(decodeEntities(href), 'https://duckduckgo.com');
    const target = url.searchParams.get('uddg');
    const resolved = target ?? url.toString();
    return /^https?:\/\//.test(resolved) && !resolved.includes('duckduckgo.com/y.js') ? resolved : null;
  } catch {
    return null;
  }
}

export function parseDuckResults(html: string, limit = 6): WebResult[] {
  const results: WebResult[] = [];
  const blocks = html.split(/<div[^>]+class="[^"]*\bresult\b[^"]*"/i).slice(1);
  for (const block of blocks) {
    const link = /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(block)
      ?? /<a[^>]+href="([^"]+)"[^>]+class="[^"]*result__a[^"]*"[^>]*>([\s\S]*?)<\/a>/i.exec(block);
    if (!link?.[1] || !link[2]) continue;
    const url = unwrapDuckLink(link[1]);
    if (!url) continue;
    const snippet = /class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(a|div|td)>/i.exec(block);
    results.push({ title: stripTags(link[2]), url, snippet: snippet?.[1] ? stripTags(snippet[1]) : '' });
    if (results.length >= limit) break;
  }
  return results;
}

/** Keyless web search for local mode, via DuckDuckGo's HTML endpoint. */
export const duckDuckGoSearch: WebSearchFn = async (query, signal) => {
  const response = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}&kl=ru-ru`, {
    headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'ru,en;q=0.8' },
    signal: signal ?? AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Поиск недоступен: HTTP ${response.status}`);
  return parseDuckResults(await response.text());
};
