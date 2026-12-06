import type { Logger } from 'pino';
import type { Repos } from '../db/repositories';
import type { ChatRow } from '../db/repositories/chats';
import type { DocumentScope } from '../db/repositories/documents';
import type { StoredMessage } from '../db/repositories/messages';
import { unavailable } from '../errors';
import type { ChatProvider } from '../llm/types';
import type { FileStorage } from '../media/storage';
import type { Serializer } from '../serialize';
import type { Attachment, MessageOptions, Source, ToolEvent } from '../types';
import { newId, type Clock } from '../util/common';
import { runAgent, type AgentEvent, type AgentResult, type ForcedMode } from './agent';
import { buildTranscript } from './history';
import { buildInstructions, PROMPT_RECENT_CHATS } from './prompt';
import { generateTitle } from './titles';
import { selectTools, type ToolDeps } from './tools';

const PROMPT_MEMORY_LIMIT = 100;
const DOCUMENT_NAME_LIMIT = 60;

export type TurnEvent =
  | { type: 'start'; messageId: string }
  | { type: 'delta'; text: string }
  | { type: 'tool'; tool: ToolEvent }
  | { type: 'sources'; sources: Source[] }
  | { type: 'attachment'; attachment: Attachment }
  | { type: 'title'; chatId: string; title: string };

export interface TurnInput {
  userId: string;
  chat: ChatRow;
  options: MessageOptions;
  timezone: string;
  taskMode: boolean;
  allowWeb: boolean;
  signal: AbortSignal;
  emit: (event: TurnEvent) => void;
  /** Called right after the reply is saved, before the (possibly slow) chat title is generated. */
  onSaved?: (result: TurnResult) => void;
}

export interface TurnResult {
  message: StoredMessage;
  outcome: AgentResult['outcome'];
  error?: string;
}

export interface TurnDeps {
  repos: Repos;
  chat: ChatProvider | null;
  storage: FileStorage;
  serializer: Serializer;
  tools: ToolDeps;
  appName: string;
  /** Local models answer one request at a time: name the chat after the reply, not alongside it. */
  sequentialTitles: boolean;
  /** Embeds the chat's new messages in the background for "memory of past chats". */
  chatIndex: { indexChat(chatId: string): void };
  clock: Clock;
  logger: Logger;
}

export function scopeForChat(chat: ChatRow): DocumentScope {
  return chat.project_id ? { kind: 'project', projectId: chat.project_id } : { kind: 'all' };
}

function forcedMode(options: MessageOptions): ForcedMode {
  if (options.image) return 'image';
  if (options.webSearch) return 'web';
  return null;
}

/** One assistant reply in a chat: prompt → agent loop → saved message (+ chat title for new chats). */
export class ChatTurnService {
  constructor(private readonly deps: TurnDeps) {}

  async run(input: TurnInput): Promise<TurnResult> {
    const provider = this.deps.chat;
    if (!provider) throw unavailable('Языковая модель не настроена: укажите OPENAI_API_KEY или запустите Ollama');
    const { repos } = this.deps;
    const history = repos.messages.listByChat(input.chat.id);
    const startTitle = this.titleFor(input, history);
    const earlyTitle = this.deps.sequentialTitles ? null : startTitle?.() ?? null;
    const messageId = newId();
    input.emit({ type: 'start', messageId });

    const transcript = await buildTranscript(history, {
      files: repos.files,
      storage: this.deps.storage,
      supportsVision: provider.supportsVision,
    });
    const result = await runAgent({
      provider,
      instructions: this.instructions(input, provider),
      transcript,
      // Scheduled runs never get tools with lasting effects: their input is the open web.
      tools: selectTools(this.deps.tools, {
        hostedWebSearch: provider.supportsHostedWebSearch,
        allowWeb: input.allowWeb,
        allowSchedule: !input.taskMode,
        allowRemember: !input.taskMode,
      }),
      hostedWebSearch: provider.supportsHostedWebSearch && input.allowWeb,
      force: forcedMode(input.options),
      restrictPages: input.taskMode,
      context: {
        userId: input.userId,
        chatId: input.chat.id,
        projectId: input.chat.project_id,
        scope: scopeForChat(input.chat),
        timezone: input.timezone,
        signal: input.signal,
      },
      emit: (event) => this.forward(input, event),
      logger: this.deps.logger,
    });

    const message = this.persist(input, messageId, result);
    const turn: TurnResult = { message, outcome: result.outcome, ...(result.error ? { error: result.error } : {}) };
    input.onSaved?.(turn);
    try {
      await this.applyTitle(input, earlyTitle ?? (result.outcome === 'stopped' ? null : startTitle?.() ?? null));
    } finally {
      this.deps.chatIndex.indexChat(input.chat.id);
    }
    return turn;
  }

  private instructions(input: TurnInput, provider: ChatProvider): string {
    const { repos } = this.deps;
    const user = repos.users.findById(input.userId);
    const project = input.chat.project_id ? repos.projects.get(input.userId, input.chat.project_id) : undefined;
    return buildInstructions({
      appName: this.deps.appName,
      now: this.deps.clock(),
      timezone: input.timezone,
      userName: user?.name ?? 'пользователь',
      memories: repos.memories.list(input.userId, PROMPT_MEMORY_LIMIT).map((memory) => memory.text),
      project: project ? { name: project.name, instructions: project.instructions } : null,
      documentNames: repos.documents.namesInScope(input.userId, scopeForChat(input.chat), DOCUMENT_NAME_LIMIT),
      options: input.options,
      taskMode: input.taskMode,
      canSchedule: !input.taskMode,
      canRemember: !input.taskMode,
      canGenerateImages: this.deps.tools.images !== null,
      recentChats: repos.chats
        .recent(input.userId, { excludeChatId: input.chat.id, limit: PROMPT_RECENT_CHATS })
        .map((chat) => ({ title: chat.title, updatedAt: chat.updatedAt, kind: chat.kind })),
    }) + (provider.supportsVision ? '' : '\n\nТекущая модель не видит изображения: если пользователь прислал картинку, скажи об этом.');
  }

  private forward(input: TurnInput, event: AgentEvent): void {
    if (event.type === 'attachment') {
      const file = this.deps.repos.files.get(input.userId, event.fileId);
      if (file) input.emit({ type: 'attachment', attachment: this.deps.serializer.attachment(file) });
      return;
    }
    input.emit(event);
  }

  private persist(input: TurnInput, id: string, result: AgentResult): StoredMessage {
    const { repos } = this.deps;
    const status = result.outcome === 'complete' ? 'complete' : result.outcome === 'stopped' ? 'stopped' : 'error';
    const message = repos.messages.insert({
      id,
      chatId: input.chat.id,
      userId: input.userId,
      role: 'assistant',
      content: result.text,
      attachmentIds: result.attachmentIds,
      sources: result.sources,
      tools: result.tools,
      status,
    });
    repos.chats.touch(input.chat.id);
    if (input.chat.project_id) repos.projects.touch(input.chat.project_id);
    return message;
  }

  private titleFor(input: TurnInput, history: readonly StoredMessage[]): (() => Promise<string>) | null {
    if (input.taskMode || input.chat.titled === 1) return null;
    const firstUser = history.find((message) => message.role === 'user');
    if (!firstUser) return null;
    return () => generateTitle(this.deps.chat, firstUser.content, this.deps.logger);
  }

  private async applyTitle(input: TurnInput, titlePromise: Promise<string> | null): Promise<void> {
    if (!titlePromise) return;
    const title = await titlePromise;
    const fresh = this.deps.repos.chats.get(input.userId, input.chat.id);
    if (!fresh || fresh.titled === 1) return;
    this.deps.repos.chats.setTitle(input.chat.id, title);
    input.emit({ type: 'title', chatId: input.chat.id, title });
  }
}
