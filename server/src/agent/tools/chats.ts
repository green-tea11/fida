import type { Repos } from '../../db/repositories';
import type { ChatRow, ChatsRepo } from '../../db/repositories/chats';
import type { StoredMessage } from '../../db/repositories/messages';
import { MAX_CHATS, RECALL_TOOLS, type ChatMatch, type ChatSearch } from '../../memory/chat-search';
import { truncate, type Clock } from '../../util/common';
import { parseDateBound, relativeDay, shortDateTime } from '../../util/dates';
import { wrapUntrusted } from '../untrusted';
import { quoted, stringArg, type AgentTool, type CitedItem, type ToolContext } from './types';

const SNIPPET = 220;
const MIN_CHATS = 3;
const RECENT_DEFAULT = 10;
const RECENT_MAX = 20;
const READ_DEFAULT = 20;
const READ_MAX = 40;
/** read_chat answers are capped so one old chat cannot crowd out the conversation. */
const READ_CHARS = 8000;
/** Budget for small-context models: Ollama gives qwen 4096 tokens, about 3800 of them taken by prompt and tools. */
export const COMPACT_READ_CHARS = 2500;
const MESSAGE_CHARS = 2500;
const TITLE_SCAN = 500;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Descriptions are kept short on purpose: local models get a 4096-token context, tools included.
const dateParams = {
  after: { type: 'string', description: 'Не раньше даты: YYYY-MM-DD, today, yesterday' },
  before: { type: 'string', description: 'Раньше даты: YYYY-MM-DD, today, yesterday' },
};

function clamp(value: unknown, fallback: number, max: number): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback;
  return Math.min(Math.max(n, 1), max);
}

function bounds(args: Record<string, unknown>, context: ToolContext, clock: Clock): { after: string | null; before: string | null } {
  const now = clock();
  return { after: parseDateBound(args.after, now, context.timezone), before: parseDateBound(args.before, now, context.timezone) };
}

function kindNote(kind: 'chat' | 'task'): string {
  return kind === 'task' ? ' · задача по расписанию' : '';
}

function matchBody(match: ChatMatch, context: ToolContext, clock: Clock): string {
  const when = `${shortDateTime(match.date, context.timezone)} (${relativeDay(match.date, clock(), context.timezone)})`;
  const recap = match.recap ? ' · пересказ другого чата — ищи исходный' : '';
  const lines = [`chat_id: ${match.chatId} · message_id: ${match.messageId}${kindNote(match.kind)}${recap} · ${when}`];
  if (match.question) lines.push(`Пользователь: ${match.question}`);
  if (match.answer) lines.push(`Ассистент: ${match.answer}`);
  return lines.join('\n');
}

export function searchChatsTool(search: ChatSearch, clock: Clock): AgentTool {
  return {
    name: 'search_chats',
    spec: {
      name: 'search_chats',
      description:
        'Поиск по прошлым чатам с пользователем по смыслу и словам (задачи по расписанию тоже, текущий чат — нет). ' +
        `Возвращает до ${MAX_CHATS} чатов: chat_id, дата и фрагмент разговора. Документы ищет search_knowledge.`,
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Тема или ключевые слова, например «отпуск Турция»' },
          ...dateParams,
          limit: { type: 'integer', description: `Сколько чатов (${MIN_CHATS}–${MAX_CHATS})` },
        },
        required: ['query'],
        additionalProperties: false,
      },
    },
    label: (args) => `Ищу в прошлых чатах: ${quoted(stringArg(args, 'query'))}`,
    async run(args, context) {
      const query = stringArg(args, 'query');
      if (!query) return { output: 'Пустой запрос.' };
      // never fewer than MIN_CHATS: with limit 1 a recap chat can hide the original conversation
      const chats = Math.max(clamp(args.limit, MAX_CHATS, MAX_CHATS), MIN_CHATS);
      const options = { excludeChatId: context.chatId, ...bounds(args, context, clock), chats };
      const matches = await search.search(context.userId, query, options, context.signal);
      if (matches.length === 0) {
        return {
          output:
            'В прошлых чатах ничего не найдено. Попробуй другие слова, а если пользователь говорит о времени ' +
            '(«вчера», «на прошлой неделе») — recent_chats.',
        };
      }
      const cited: CitedItem[] = matches.map((match) => ({
        source: { type: 'chat', title: match.title, chatId: match.chatId, snippet: truncate(match.question ?? match.answer ?? '', SNIPPET) },
        body: matchBody(match, context, clock),
      }));
      return { cited };
    },
  };
}

export function recentChatsTool(chats: ChatsRepo, clock: Clock): AgentTool {
  return {
    name: 'recent_chats',
    spec: {
      name: 'recent_chats',
      description:
        'Недавние чаты пользователя (без текущего), свежие первыми: chat_id, дата, проект, начало первого вопроса. ' +
        'Для вопросов о времени: «о чём мы вчера говорили», «продолжим вчерашний разговор».',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'integer', description: `Сколько чатов (1–${RECENT_MAX})` },
          ...dateParams,
        },
        additionalProperties: false,
      },
    },
    label: () => 'Смотрю недавние чаты',
    async run(args, context) {
      const rows = chats.recent(context.userId, {
        excludeChatId: context.chatId,
        ...bounds(args, context, clock),
        limit: clamp(args.limit, RECENT_DEFAULT, RECENT_MAX),
      });
      if (rows.length === 0) return { output: 'Других чатов за этот период нет.' };
      const now = clock();
      const lines = rows.map((row) => {
        const project = row.projectName ? ` · проект «${row.projectName}»` : '';
        const first = row.firstQuestion ? `\n  Первый вопрос: ${truncate(row.firstQuestion.replace(/\s+/g, ' '), 200)}` : '';
        const when = `${shortDateTime(row.updatedAt, context.timezone)} (${relativeDay(row.updatedAt, now, context.timezone)})`;
        return `- «${row.title}»${kindNote(row.kind)}${project} · chat_id: ${row.id} · последняя активность: ${when} · сообщений: ${row.messageCount}${first}`;
      });
      return { output: wrapUntrusted('recent_chats', lines.join('\n')) };
    },
  };
}

/**
 * The chat the model asked for: by id, or — when a small model passes a name or a topic instead —
 * the latest other chat whose title contains it, preferring chats where the topic was discussed
 * over chats that only retold them (titles only, compared in JS because SQLite's LIKE folds case
 * for ASCII only).
 */
function findChat(repos: Pick<Repos, 'chats' | 'messages'>, userId: string, raw: string, currentChatId: string): ChatRow | undefined {
  const byId = repos.chats.get(userId, raw);
  if (byId || UUID.test(raw) || !raw) return byId;
  const needle = raw.toLowerCase();
  const titled = repos.chats.list(userId, { limit: TITLE_SCAN }).filter((chat) => chat.id !== currentChatId && chat.title.toLowerCase().includes(needle));
  const recaps = repos.messages.chatsUsingTools(titled.map((chat) => chat.id), RECALL_TOOLS);
  return titled.find((chat) => !recaps.has(chat.id)) ?? titled[0];
}

function messageBlock(message: StoredMessage, timeZone: string, budget: number): string {
  const who = message.role === 'user' ? 'Пользователь' : 'Ассистент';
  const limit = Math.min(MESSAGE_CHARS, Math.floor(budget * 0.8));
  const body = message.content.length > limit ? `${message.content.slice(0, limit)}…[сообщение обрезано]` : message.content;
  return `[${shortDateTime(message.createdAt, timeZone)}] ${who}:\n${body || '(пусто)'}`;
}

/** Messages to show: the last `count`, or `count` around an anchor; then trimmed to the size cap. */
function windowOf(messages: readonly StoredMessage[], count: number, anchorId: string, budget: number): StoredMessage[] {
  const anchor = anchorId ? messages.findIndex((message) => message.id === anchorId) : -1;
  const center = anchor >= 0 ? anchor : messages.length - 1;
  const start = anchor >= 0 ? Math.max(0, Math.min(center - Math.floor(count / 2), messages.length - count)) : Math.max(0, messages.length - count);
  let shown = messages.slice(start, start + count);
  const distance = (message: StoredMessage): number => Math.abs(messages.indexOf(message) - center);
  const size = (list: readonly StoredMessage[]): number => list.reduce((sum, message) => sum + message.content.length + 40, 0);
  while (shown.length > 1 && size(shown) > budget) {
    const farthest = shown.reduce((far, message) => (distance(message) > distance(far) ? message : far));
    shown = shown.filter((message) => message !== farthest);
  }
  return shown;
}

export function readChatTool(
  repos: Pick<Repos, 'chats' | 'messages' | 'projects'>,
  clock: Clock,
  budget: number = READ_CHARS,
): AgentTool {
  return {
    name: 'read_chat',
    spec: {
      name: 'read_chat',
      description: 'Открывает прошлый чат по chat_id и возвращает переписку с датами: последние сообщения или окно вокруг message_id.',
      parameters: {
        type: 'object',
        properties: {
          chat_id: { type: 'string', description: 'chat_id из search_chats или recent_chats' },
          around_message_id: { type: 'string', description: 'message_id из search_chats' },
          limit: { type: 'integer', description: `Сколько сообщений (1–${READ_MAX})` },
        },
        required: ['chat_id'],
        additionalProperties: false,
      },
    },
    label: (args, context) => {
      const chat = findChat(repos, context.userId, stringArg(args, 'chat_id'), context.chatId);
      return `Читаю чат ${quoted(chat?.title ?? 'без названия')}`;
    },
    async run(args, context) {
      const raw = stringArg(args, 'chat_id');
      const chat = raw ? findChat(repos, context.userId, raw, context.chatId) : undefined;
      if (!chat) return { output: 'Чат не найден. Возьми chat_id из search_chats или recent_chats.' };
      if (chat.id === context.chatId) return { output: 'Это текущий чат — его переписка у тебя уже есть.' };
      const messages = repos.messages.listByChat(chat.id).filter((message) => message.content.trim() || message.role === 'user');
      if (messages.length === 0) return { output: `В чате «${chat.title}» пока нет сообщений.` };
      const shown = windowOf(messages, clamp(args.limit, READ_DEFAULT, READ_MAX), stringArg(args, 'around_message_id'), budget);
      const project = chat.project_id ? repos.projects.get(context.userId, chat.project_id) : undefined;
      const first = messages.indexOf(shown[0]!) + 1;
      const header = [
        `Чат «${chat.title}» · chat_id: ${chat.id}${kindNote(chat.kind)}${project ? ` · проект «${project.name}»` : ''}`,
        `Создан ${shortDateTime(chat.created_at, context.timezone)}, сообщений: ${messages.length}. Показаны ${first}–${first + shown.length - 1}.`,
      ].join('\n');
      const body = [header, ...shown.map((message) => messageBlock(message, context.timezone, budget))].join('\n\n');
      return {
        cited: [
          {
            source: { type: 'chat', title: chat.title, chatId: chat.id, snippet: truncate(shown[0]?.content ?? '', SNIPPET) },
            body: truncate(body, budget + 200),
          },
        ],
      };
    },
  };
}
