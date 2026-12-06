import type { FetchedPage } from '../../web/fetch-page';
import type { WebSearchFn } from '../../web/duckduckgo';
import { truncate } from '../../util/common';
import { quoted, stringArg, type AgentTool } from './types';

export const PAGE_CHAR_LIMIT = 20_000;

export type PageFetcher = (url: string) => Promise<FetchedPage>;

/** A brand-like token: Latin letters, at least 4 of them, optionally with a domain (tanbala, tanbala.kz). */
const NAME_TOKEN = /^[a-z][a-z0-9-]{3,}(?:\.[a-z]{2,})?$/i;

/**
 * Extra words can drown a rare name: «Tanbala новый проект» returns a «новый проект» about flamenco,
 * while «tanbala» alone finds the site first. When the query carries such a name and no result
 * mentions it, the search is repeated with the name alone.
 */
export function nameOnlyQuery(query: string, results: readonly { title: string; url: string }[]): string | null {
  const words = query.trim().split(/\s+/);
  const names = words.filter((word) => NAME_TOKEN.test(word));
  if (names.length === 0 || names.length === words.length) return null;
  const found = (name: string) => {
    const needle = name.toLowerCase().replace(/\.[a-z]{2,}$/, '');
    return results.some((result) => `${result.title} ${result.url}`.toLowerCase().includes(needle));
  };
  return names.some(found) ? null : names.join(' ');
}

export function webSearchTool(search: WebSearchFn): AgentTool {
  return {
    name: 'web_search',
    spec: {
      name: 'web_search',
      description:
        'Поиск в интернете. Возвращает заголовки, ссылки и короткие выдержки. Для подробностей открой нужную страницу через read_webpage. ' +
        'Ищи короткими запросами из ключевых слов; название (компания, проект, бренд) ищи само по себе, без «новый», «что такое». ' +
        'Если точного совпадения нет — сделай ещё запрос: другое написание, название с доменом (.kz, .ru, .com).',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string', description: 'Поисковый запрос' } },
        required: ['query'],
        additionalProperties: false,
      },
    },
    label: (args) => `Ищу в интернете: ${quoted(stringArg(args, 'query'))}`,
    async run(args, context) {
      const query = stringArg(args, 'query');
      if (!query) return { output: 'Пустой запрос.' };
      let results = await search(query, context.signal);
      const retry = nameOnlyQuery(query, results);
      if (retry) {
        // the name alone first: that is what the person most likely meant
        const exact = await search(retry, context.signal).catch(() => []);
        const seen = new Set(exact.map((result) => result.url));
        results = [...exact, ...results.filter((result) => !seen.has(result.url))].slice(0, Math.max(results.length, 8));
      }
      if (results.length === 0) return { output: 'Поиск в интернете ничего не дал. Попробуй переформулировать запрос.' };
      return {
        cited: results.map((result) => ({
          source: { type: 'web', title: result.title, url: result.url, snippet: result.snippet },
          body: `${result.url}\n${result.snippet}`,
        })),
      };
    },
  };
}

export function readWebpageTool(fetchPage: PageFetcher): AgentTool {
  return {
    name: 'read_webpage',
    spec: {
      name: 'read_webpage',
      description: 'Открывает страницу по ссылке (http/https) и возвращает её текст. Локальные и внутренние адреса запрещены.',
      parameters: {
        type: 'object',
        properties: { url: { type: 'string', description: 'Полная ссылка на страницу' } },
        required: ['url'],
        additionalProperties: false,
      },
    },
    label: (args) => {
      const url = stringArg(args, 'url');
      try {
        return `Читаю страницу ${new URL(url).hostname}`;
      } catch {
        return 'Читаю страницу';
      }
    },
    async run(args) {
      const url = stringArg(args, 'url');
      if (!url) return { output: 'Не указана ссылка.' };
      const page = await fetchPage(url);
      const text = page.text.length > PAGE_CHAR_LIMIT ? `${page.text.slice(0, PAGE_CHAR_LIMIT)}\n…[страница обрезана]` : page.text;
      return {
        cited: [
          {
            source: { type: 'web', title: page.title || page.url, url: page.url, snippet: truncate(page.text, 220) },
            body: `${page.url}\n${text || '(на странице нет текста)'}`,
          },
        ],
      };
    },
  };
}
