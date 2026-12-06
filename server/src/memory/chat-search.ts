import type { Logger } from 'pino';
import type { Repos } from '../db/repositories';
import type { MessageFilter } from '../db/repositories/message-vectors';
import type { RankedMessage, StoredMessage } from '../db/repositories/messages';
import type { Embedder } from '../llm/types';
import { reciprocalRankFusion } from '../rag/fusion';
import { topK } from '../rag/vector';
import { buildFtsQuery, CONVERSATION_STOP_WORDS, searchTerms, termStem } from '../util/fts';

export const MAX_CHATS = 5;
const CANDIDATES = 50;
const MIN_COSINE = 0.2;
/** Vector hits far below the best one are noise: every chat is "somewhat similar" to any query. */
const COSINE_SPREAD = 0.15;
const QUESTION_CHARS = 400;
const ANSWER_CHARS = 800;
const EXCHANGE_CHARS = QUESTION_CHARS + ANSWER_CHARS;
/** A chat where the assistant used these only retold other chats. */
export const RECALL_TOOLS: readonly string[] = ['search_chats', 'recent_chats', 'read_chat'];

export interface ChatSearchOptions extends MessageFilter {
  /** How many chats to return, at most MAX_CHATS. */
  chats?: number;
}

/** One past chat that matched, with the exchange around its best hit. */
export interface ChatMatch {
  chatId: string;
  title: string;
  kind: 'chat' | 'task';
  /** The message that matched best. */
  messageId: string;
  /** In this chat the assistant retold other chats (it used the chat-memory tools). */
  recap: boolean;
  date: string;
  question: string | null;
  answer: string | null;
}

/** A window of `max` characters around the first query word, with «…» where text was cut. */
export function excerpt(text: string, terms: readonly string[], max: number): string {
  if (text.length <= max) return text;
  const lower = text.toLowerCase();
  const positions = terms.map((term) => lower.indexOf(termStem(term))).filter((position) => position >= 0);
  const center = positions.length > 0 ? Math.min(...positions) : 0;
  const start = Math.max(0, Math.min(center - Math.floor(max / 3), text.length - max));
  const head = start > 0 ? '…' : '';
  const tail = start + max < text.length ? '…' : '';
  return `${head}${text.slice(start, start + max).trim()}${tail}`;
}

/**
 * Hybrid search over the user's past messages, the way documents are searched: BM25 over FTS5
 * plus cosine over message embeddings, merged with Reciprocal Rank Fusion, then grouped by chat.
 * Without (working) embeddings it quietly stays keyword-only.
 */
export class ChatSearch {
  constructor(
    private readonly repos: Pick<Repos, 'messages' | 'messageVectors' | 'chats'>,
    private readonly embedder: Embedder | null,
    private readonly logger: Logger,
  ) {}

  async search(userId: string, query: string, options: ChatSearchOptions, signal?: AbortSignal): Promise<ChatMatch[]> {
    const fts = buildFtsQuery(query, CONVERSATION_STOP_WORDS);
    const keyword = fts ? this.repos.messages.keywordRanking(userId, fts, options, CANDIDATES) : [];
    const vector = await this.vectorRanking(userId, query, options, signal);
    const fused = reciprocalRankFusion([keyword, vector]);
    const messages = new Map(this.repos.messages.byRowids(fused.map((entry) => entry.id)).map((message) => [message.rowid, message]));
    const best = new Map<string, RankedMessage>();
    for (const { id } of fused) {
      const message = messages.get(id);
      if (message && !best.has(message.chatId)) best.set(message.chatId, message);
    }
    // "What did we say about X?" chats repeat X and would outrank the chat where X was discussed
    const recaps = this.repos.messages.chatsUsingTools([...best.keys()], RECALL_TOOLS);
    const ordered = [...best.values()].sort((a, b) => Number(recaps.has(a.chatId)) - Number(recaps.has(b.chatId)));
    const limit = Math.min(Math.max(options.chats ?? MAX_CHATS, 1), MAX_CHATS);
    const terms = searchTerms(query, CONVERSATION_STOP_WORDS);
    return ordered.slice(0, limit).flatMap((message) => this.toMatch(userId, message, terms, recaps.has(message.chatId)));
  }

  private async vectorRanking(userId: string, query: string, filter: MessageFilter, signal?: AbortSignal): Promise<number[]> {
    if (!this.embedder) return [];
    const candidates = this.repos.messageVectors.candidates(userId, this.embedder.model, filter);
    if (candidates.length === 0) return [];
    try {
      const [vector] = await this.embedder.embed([query], signal);
      if (!vector) return [];
      const hits = topK(vector, candidates, CANDIDATES * 3);
      const floor = Math.max(MIN_COSINE, (hits[0]?.score ?? 0) - COSINE_SPREAD);
      // a message has several parts: keep its best one
      return [...new Set(hits.filter((hit) => hit.score >= floor).map((hit) => hit.id))].slice(0, CANDIDATES);
    } catch (error) {
      this.logger.warn({ err: error }, 'Поиск по смыслу в прошлых чатах недоступен, используется поиск по словам');
      return [];
    }
  }

  private toMatch(userId: string, hit: RankedMessage, terms: readonly string[], recap: boolean): ChatMatch[] {
    const chat = this.repos.chats.get(userId, hit.chatId);
    if (!chat) return [];
    const pair = this.exchange(hit);
    const questionBudget = pair.answer ? QUESTION_CHARS : EXCHANGE_CHARS;
    const answerBudget = pair.question ? ANSWER_CHARS : EXCHANGE_CHARS;
    return [
      {
        chatId: chat.id,
        title: chat.title,
        kind: chat.kind,
        messageId: hit.id,
        recap,
        date: hit.createdAt,
        question: pair.question ? excerpt(pair.question.content, terms, questionBudget) : null,
        answer: pair.answer ? excerpt(pair.answer.content, terms, answerBudget) : null,
      },
    ];
  }

  /** The user's question and the assistant's answer that the hit belongs to. */
  private exchange(hit: RankedMessage): { question: StoredMessage | null; answer: StoredMessage | null } {
    if (hit.role === 'user') {
      const next = this.repos.messages.neighbour(hit.chatId, hit.seq, 'after');
      return { question: hit, answer: next?.role === 'assistant' && next.content.trim() ? next : null };
    }
    const previous = this.repos.messages.neighbour(hit.chatId, hit.seq, 'before');
    return { question: previous?.role === 'user' ? previous : null, answer: hit };
  }
}
