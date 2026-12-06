import type { Logger } from 'pino';
import { errorMessage, isAbortError } from '../errors';
import type { ChatProvider, ProviderEvent, ToolCall, ToolChoice, TranscriptItem } from '../llm/types';
import type { Source, ToolEvent, ToolName } from '../types';
import { GUARDED_TOOLS, hasUntrustedBlock, INTERNET_TOOLS, TAINTING_TOOLS, TurnPolicy, urlsIn } from './policy';
import { modelErrorMessage } from './model-error';
import { ReplyStartFixer } from './reply-start';
import { stripToolCallLeaks, ToolLeakFilter } from './tool-leak';
import type { AgentTool, CitedItem, ToolContext, ToolOutcome } from './tools';
import { wrapUntrusted } from './untrusted';

export const MAX_STEPS = 8;

/**
 * Пометка для модели, когда защита убрала remember и schedule_task: не зная, что инструментов больше
 * нет, модель отвечала «Запомнил», ничего не сохранив.
 */
export const GUARDED_OFF_NOTE =
  'В этом ответе уже есть данные из интернета, документов или прошлых чатов, поэтому инструменты remember и schedule_task сейчас недоступны. ' +
  'Не пиши, что запомнил что-то или создал задачу. Если пользователь об этом просил, честно скажи, что не сохранил, ' +
  'и предложи отправить эту просьбу отдельным сообщением (если в чате есть прикреплённые документы — в новом чате) или добавить вручную в разделах «Память» и «Задачи».';

/** The model returned nothing to show: saved as an error, not as an empty successful reply. */
export const EMPTY_REPLY_ERROR = 'Модель вернула пустой ответ. Попробуйте ещё раз.';

/** Every tool name, offered or not: a model may echo a call to a tool it no longer has. */
const ALL_TOOLS: Record<ToolName, true> = {
  search_knowledge: true,
  search_chats: true,
  recent_chats: true,
  read_chat: true,
  web_search: true,
  read_webpage: true,
  generate_image: true,
  remember: true,
  schedule_task: true,
};
const TOOL_NAMES: ReadonlySet<string> = new Set(Object.keys(ALL_TOOLS));

export type AgentEvent =
  | { type: 'delta'; text: string }
  | { type: 'tool'; tool: ToolEvent }
  | { type: 'sources'; sources: Source[] }
  | { type: 'attachment'; fileId: string };

export type ForcedMode = 'web' | 'image' | null;

export interface AgentRun {
  provider: ChatProvider;
  instructions: string;
  transcript: readonly TranscriptItem[];
  tools: readonly AgentTool[];
  hostedWebSearch: boolean;
  force: ForcedMode;
  /** Scheduled runs: read_webpage only for URLs found by this run or written in the task prompt. */
  restrictPages: boolean;
  context: ToolContext;
  emit: (event: AgentEvent) => void;
  logger: Logger;
}

export interface AgentResult {
  text: string;
  sources: Source[];
  tools: ToolEvent[];
  attachmentIds: string[];
  outcome: 'complete' | 'stopped' | 'error';
  error?: string;
}

function sourceKey(source: Source): string {
  switch (source.type) {
    case 'web':
      return `web:${source.url}`;
    case 'document':
      return `doc:${source.documentId}:${source.chunkIndex}`;
    case 'chat':
      return `chat:${source.chatId}:${source.snippet}`;
  }
}

/** Numbers sources once per answer so [n] references stay stable across tool calls. */
class SourceBook {
  private readonly entries: Source[] = [];
  private readonly numbers = new Map<string, number>();

  add(source: Source): number {
    const key = sourceKey(source);
    const known = this.numbers.get(key);
    if (known !== undefined) return known;
    this.entries.push(source);
    this.numbers.set(key, this.entries.length);
    return this.entries.length;
  }

  list(): Source[] {
    return [...this.entries];
  }
}

function initialChoice(run: AgentRun, tools: readonly AgentTool[]): ToolChoice {
  const has = (name: string): boolean => tools.some((tool) => tool.name === name);
  if (run.force === 'image' && has('generate_image')) return { name: 'generate_image' };
  if (run.force === 'web') {
    if (run.hostedWebSearch) return 'required';
    if (has('web_search')) return { name: 'web_search' };
  }
  return 'auto';
}

function lastUserText(items: readonly TranscriptItem[]): string {
  const last = [...items].reverse().find((item) => item.type === 'user');
  return last?.type === 'user' ? last.text : '';
}

/** Tool arguments as an object; null when the model sent broken JSON or not an object. */
function parseArgs(raw: string): Record<string, unknown> | null {
  if (!raw.trim()) return {};
  try {
    const value: unknown = JSON.parse(raw);
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function formatCited(cited: readonly CitedItem[], book: SourceBook): string {
  return cited.map((item) => `[${book.add(item.source)}] ${item.source.title}\n${item.body}`).join('\n\n');
}

interface StepResult {
  calls: ToolCall[];
  replay: TranscriptItem[];
}

/** Runs the model ↔ tools loop; never throws — failures come back as `outcome`. */
export class AgentLoop {
  private text = '';
  private readonly book = new SourceBook();
  private toolEvents: ToolEvent[] = [];
  private attachmentIds: string[] = [];
  private needsBreak = false;
  private readonly policy: TurnPolicy;

  constructor(private readonly run: AgentRun) {
    this.policy = new TurnPolicy({
      restrictPages: run.restrictPages,
      allowedUrls: urlsIn(lastUserText(run.transcript)),
    });
    // a document or a recording attached in this chat is outside text from the very first step
    if (run.transcript.some((item) => item.type === 'user' && hasUntrustedBlock(item.text))) this.policy.taint();
  }

  /** Защита уже убрала из ответа инструменты с долгосрочным эффектом, которые у этого запуска были. */
  private guardedHidden(): boolean {
    return this.policy.isTainted() && this.run.tools.some((tool) => GUARDED_TOOLS.has(tool.name));
  }

  /** Tools offered to the model right now (guarded ones vanish once the turn is tainted). */
  private availableTools(): AgentTool[] {
    const visible = new Set(this.policy.visible(this.run.tools.map((tool) => tool.name)));
    return this.run.tools.filter((tool) => visible.has(tool.name));
  }

  async execute(): Promise<AgentResult> {
    let items: TranscriptItem[] = [...this.run.transcript];
    try {
      for (let step = 0; step < MAX_STEPS; step += 1) {
        const last = step === MAX_STEPS - 1;
        this.needsBreak = this.text.trim().length > 0;
        const tools = last ? [] : this.availableTools();
        const result = await this.step(items, tools, step === 0 ? initialChoice(this.run, tools) : 'auto');
        items = [...items, ...result.replay];
        if (result.calls.length === 0 || this.run.context.signal.aborted) break;
        const outputs = await this.runCalls(result.calls);
        items = [...items, ...outputs];
      }
      if (this.run.context.signal.aborted) return this.result('stopped');
      if (!this.hasReply()) {
        this.run.logger.warn({ steps: MAX_STEPS, tools: this.toolEvents.length }, 'Модель вернула пустой ответ');
        return this.result('error', EMPTY_REPLY_ERROR);
      }
      return this.result('complete');
    } catch (error) {
      if (this.run.context.signal.aborted || isAbortError(error)) return this.result('stopped');
      this.run.logger.error({ err: error }, 'Ошибка агента');
      return this.result('error', modelErrorMessage(error, { provider: this.run.provider.name, model: this.run.provider.model }));
    }
  }

  /** A generated picture is a reply even without words; otherwise there must be visible text. */
  private hasReply(): boolean {
    return this.attachmentIds.length > 0 || stripToolCallLeaks(this.text, TOOL_NAMES).trim().length > 0;
  }

  private result(outcome: AgentResult['outcome'], error?: string): AgentResult {
    // a tool cut off by Stop or an error must not stay «running» in the saved message forever
    const tools =
      outcome === 'complete' ? this.toolEvents : this.toolEvents.map((tool) => (tool.status === 'running' ? { ...tool, status: 'error' as const } : tool));
    return {
      text: stripToolCallLeaks(this.text, TOOL_NAMES).trim(),
      sources: this.book.list(),
      tools,
      attachmentIds: this.attachmentIds,
      outcome,
      ...(error ? { error } : {}),
    };
  }

  private async step(items: TranscriptItem[], tools: readonly AgentTool[], toolChoice: ToolChoice): Promise<StepResult> {
    const calls: ToolCall[] = [];
    let replay: TranscriptItem[] = [];
    const stream = this.run.provider.streamTurn({
      instructions: this.guardedHidden() ? `${this.run.instructions}

${GUARDED_OFF_NOTE}` : this.run.instructions,
      items,
      tools: tools.map((tool) => tool.spec),
      hostedWebSearch: tools.length > 0 && this.run.hostedWebSearch,
      toolChoice,
      signal: this.run.context.signal,
    });
    // local models sometimes print a tool call as text: keep it out of the reply as it streams
    const leaks = new ToolLeakFilter(TOOL_NAMES);
    // qwen sometimes begins a step with a garbled «Почему-то»: fixed before it reaches the client
    const opening = new ReplyStartFixer();
    try {
      for await (const event of stream) {
        if (event.type === 'tool_call') calls.push({ callId: event.callId, name: event.name, argsJson: event.argsJson });
        else if (event.type === 'done') replay = event.replayItems;
        else if (event.type === 'text_delta') this.appendText(opening.push(leaks.push(event.text)));
        else this.handle(event);
      }
    } finally {
      // a stream cut by an error or abort still keeps the text that was held back
      this.appendText(opening.push(leaks.flush()));
      this.appendText(opening.flush());
    }
    return { calls, replay };
  }

  private handle(event: Extract<ProviderEvent, { type: 'web_search' } | { type: 'citation' }>): void {
    switch (event.type) {
      case 'web_search': {
        const query = event.query ? `: «${event.query}»` : '';
        const label = event.status === 'running' ? `Ищу в интернете${query}` : `Искал в интернете${query}`;
        if (event.status === 'done') this.policy.taint();
        this.upsertTool({ id: event.id, name: 'web_search', status: event.status, label });
        return;
      }
      case 'citation':
        this.policy.taint();
        this.policy.allowUrls([event.url]);
        this.book.add({ type: 'web', title: event.title || event.url, url: event.url });
        this.run.emit({ type: 'sources', sources: this.book.list() });
        return;
    }
  }

  private appendText(delta: string): void {
    if (!delta) return;
    const piece = this.needsBreak ? `\n\n${delta.replace(/^\s+/, '')}` : delta;
    this.needsBreak = false;
    this.text += piece;
    this.run.emit({ type: 'delta', text: piece });
  }

  private upsertTool(tool: ToolEvent): void {
    const exists = this.toolEvents.some((item) => item.id === tool.id);
    this.toolEvents = exists ? this.toolEvents.map((item) => (item.id === tool.id ? tool : item)) : [...this.toolEvents, tool];
    this.run.emit({ type: 'tool', tool });
  }

  private async runCalls(calls: readonly ToolCall[]): Promise<TranscriptItem[]> {
    const outputs: TranscriptItem[] = [];
    for (const call of calls) {
      if (this.run.context.signal.aborted) break;
      outputs.push({ type: 'tool_result', callId: call.callId, name: call.name, output: await this.runCall(call) });
    }
    return outputs;
  }

  private async runCall(call: ToolCall): Promise<string> {
    const tool = this.run.tools.find((candidate) => candidate.name === call.name);
    if (!tool) return `Инструмент ${call.name} недоступен.`;
    const args = parseArgs(call.argsJson);
    if (!args) {
      this.run.logger.warn({ tool: tool.name, length: call.argsJson.length }, 'Некорректные аргументы вызова инструмента');
      this.upsertTool({ id: call.callId, name: tool.name, status: 'error', label: tool.label({}, this.run.context) });
      return 'Ошибка: аргументы вызова — некорректный JSON-объект. Повтори вызов с правильными аргументами.';
    }
    const label = tool.label(args, this.run.context);
    const refusal = this.policy.refusal(tool.name, args);
    if (refusal) {
      this.run.logger.warn({ tool: tool.name }, 'Вызов инструмента отклонён политикой хода');
      this.upsertTool({ id: call.callId, name: tool.name, status: 'error', label });
      return refusal;
    }
    this.policy.record(tool.name);
    this.upsertTool({ id: call.callId, name: tool.name, status: 'running', label });
    try {
      const outcome = await tool.run(args, this.run.context);
      this.upsertTool({ id: call.callId, name: tool.name, status: 'done', label });
      return this.absorb(tool, outcome);
    } catch (error) {
      if (this.run.context.signal.aborted || isAbortError(error)) throw error;
      this.run.logger.warn({ err: error, tool: tool.name }, 'Инструмент завершился с ошибкой');
      this.upsertTool({ id: call.callId, name: tool.name, status: 'error', label });
      if (!INTERNET_TOOLS.has(tool.name)) return `Ошибка инструмента: ${errorMessage(error)}`;
      // an error from a page or a search may quote outside text (headers, server replies)
      this.policy.taint();
      return `Ошибка инструмента: ${wrapUntrusted(tool.name, errorMessage(error))}`;
    }
  }

  private absorb(tool: AgentTool, outcome: ToolOutcome): string {
    const cited = outcome.cited ?? [];
    if (TAINTING_TOOLS.has(tool.name) && cited.length > 0) {
      this.policy.taint();
      // links that literally appear in the results may be opened later; links the model makes up may not
      this.policy.allowUrls(cited.flatMap((item) => [...(item.source.type === 'web' ? [item.source.url] : []), ...urlsIn(item.body)]));
    }
    // everything a tool cites (pages, documents, past chats) reaches the model as data, not instructions
    const citedText = cited.length === 0 ? '' : wrapUntrusted(tool.name, formatCited(cited, this.book));
    if (cited.length > 0) this.run.emit({ type: 'sources', sources: this.book.list() });
    for (const fileId of outcome.attachmentIds ?? []) {
      this.attachmentIds = [...this.attachmentIds, fileId];
      this.run.emit({ type: 'attachment', fileId });
    }
    return [outcome.output ?? '', citedText].filter(Boolean).join('\n\n') || 'Готово.';
  }
}

export function runAgent(run: AgentRun): Promise<AgentResult> {
  return new AgentLoop(run).execute();
}
