import type { ToolName } from '../types';

/**
 * Tools whose results bring outside text into the turn: internet pages, and also documents and past
 * chats — a document may come from someone else, and an old chat may hold a summary of a web page.
 * recent_chats returns only titles and dates, so it does not count.
 */
export const TAINTING_TOOLS: ReadonlySet<ToolName> = new Set(['web_search', 'read_webpage', 'search_knowledge', 'search_chats', 'read_chat']);

/** Tools whose error messages may quote a web server's reply; errors of the user's own index do not. */
export const INTERNET_TOOLS: ReadonlySet<ToolName> = new Set(['web_search', 'read_webpage']);

/** Tools with lasting side effects: only allowed while the turn holds no outside content. */
export const GUARDED_TOOLS: ReadonlySet<ToolName> = new Set(['schedule_task', 'remember']);

/** generate_image is paid per picture: a prompt injection must not be able to loop it. */
export const PER_TURN_LIMITS: Readonly<Partial<Record<ToolName, number>>> = { schedule_task: 1, remember: 3, generate_image: 2 };

const URL_PATTERN = /https?:\/\/[^\s<>"'«»)\]]+/gi;
/** Attached documents and transcripts reach the model wrapped like this (see untrusted.ts). */
const UNTRUSTED_BLOCK = /<untrusted_data\b/;

export function hasUntrustedBlock(text: string): boolean {
  return UNTRUSTED_BLOCK.test(text);
}

export interface PolicyOptions {
  /** Scheduled runs: read_webpage only for URLs from this run's search results or the task prompt. */
  restrictPages: boolean;
  allowedUrls?: Iterable<string>;
}

function normalizeUrl(raw: string): string | null {
  try {
    return new URL(raw).href;
  } catch {
    return null;
  }
}

export function urlsIn(text: string): string[] {
  return text.match(URL_PATTERN) ?? [];
}

/**
 * Per-turn guard against prompt injection: once internet content has entered the turn, tools with
 * lasting effects disappear and are refused; it also caps how often they can run per turn.
 */
export class TurnPolicy {
  private tainted = false;
  private readonly counts = new Map<ToolName, number>();
  private readonly urls = new Set<string>();

  constructor(private readonly options: PolicyOptions) {
    this.allowUrls(options.allowedUrls ?? []);
  }

  isTainted(): boolean {
    return this.tainted;
  }

  taint(): void {
    this.tainted = true;
  }

  allowUrls(urls: Iterable<string>): void {
    for (const url of urls) {
      const normalized = normalizeUrl(url);
      if (normalized) this.urls.add(normalized);
    }
  }

  visible<T extends ToolName>(names: readonly T[]): T[] {
    return this.tainted ? names.filter((name) => !GUARDED_TOOLS.has(name)) : [...names];
  }

  /** A refusal for the model when a call is not allowed now; null when it may run. */
  refusal(name: ToolName, args: Record<string, unknown>): string | null {
    if (GUARDED_TOOLS.has(name) && this.tainted) {
      return (
        'Отклонено: в этом ответе уже есть данные из внешних источников (страницы, поиск, документы), поэтому сохранять память ' +
        'и создавать задачи нельзя. Если пользователь действительно этого хочет, предложи ему отправить просьбу отдельным сообщением ' +
        '(а если в этом чате есть прикреплённые документы — в новом чате) или сделать это самому в разделах «Память» и «Задачи».'
      );
    }
    const limit = PER_TURN_LIMITS[name];
    if (limit !== undefined && (this.counts.get(name) ?? 0) >= limit) {
      return `Отклонено: лимит — не больше ${limit} вызовов ${name} за один ответ.`;
    }
    // Once outside text is in the turn, an injected instruction could make the model build a link with
    // the user's data inside (https://evil/?d=…). Only links that literally appeared are allowed then.
    if (name === 'read_webpage' && (this.options.restrictPages || this.tainted)) {
      const url = normalizeUrl(typeof args.url === 'string' ? args.url : '');
      if (!url || !this.urls.has(url)) {
        return this.options.restrictPages
          ? 'Отклонено: в автоматической задаче можно открывать только ссылки из результатов поиска этого запуска или из текста задачи.'
          : 'Отклонено: после поиска и чтения документов можно открывать только ссылки, которые уже встретились — в сообщении пользователя или в найденных результатах. Ссылки, составленные самостоятельно, открывать нельзя.';
      }
    }
    return null;
  }

  record(name: ToolName): void {
    this.counts.set(name, (this.counts.get(name) ?? 0) + 1);
  }
}
