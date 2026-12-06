import type OpenAI from 'openai';
import type {
  ChatCompletionChunk,
  ChatCompletionContentPart,
  ChatCompletionCreateParamsNonStreaming,
  ChatCompletionCreateParamsStreaming,
  ChatCompletionMessageParam,
  ChatCompletionTool,
  ChatCompletionToolChoiceOption,
} from 'openai/resources/chat/completions';
import type { ChatProvider, CompleteRequest, ProviderEvent, ToolChoice, ToolSpec, TranscriptItem, TurnRequest } from './types';

const PROVIDER = 'chat';

export interface ChatCompletionsProviderOptions {
  client: OpenAI;
  model: string;
  /** Cheaper model for chat titles and other light work; the main model when absent. */
  lightModel?: string;
  name: string;
  supportsVision: boolean;
  /** Provider-specific request fields for agent turns, e.g. OpenRouter's `reasoning`. */
  requestExtras?: Record<string, unknown>;
  /** The same for light one-shot completions (titles): usually reasoning switched off. */
  completeExtras?: Record<string, unknown>;
  /** Used instead of both when the model refuses to work with reasoning switched off. */
  reasoningFallback?: Record<string, unknown>;
}

/** OpenRouter's answer for models whose reasoning cannot be turned off. */
const REASONING_REQUIRED = /reasoning is mandatory|cannot be disabled/i;

const isReasoningRequired = (error: unknown): boolean =>
  (error as { status?: unknown } | null)?.status === 400 && REASONING_REQUIRED.test(error instanceof Error ? error.message : String(error));

/** A piece of the model's reasoning as OpenRouter streams it (`reasoning_details`). */
interface ReasoningDetail {
  type: string;
  index?: number;
  text?: string;
  summary?: string;
  [key: string]: unknown;
}

interface PartialCall {
  id: string;
  name: string;
  args: string;
}

function userContent(item: Extract<TranscriptItem, { type: 'user' }>, vision: boolean): string | ChatCompletionContentPart[] {
  if (!vision || item.images.length === 0) return item.text;
  return [
    { type: 'text', text: item.text },
    ...item.images.map((image) => ({ type: 'image_url' as const, image_url: { url: image.dataUrl } })),
  ];
}

function toMessages(instructions: string, items: readonly TranscriptItem[], vision: boolean): ChatCompletionMessageParam[] {
  const history = items.map((item): ChatCompletionMessageParam => {
    switch (item.type) {
      case 'user':
        return { role: 'user', content: userContent(item, vision) };
      case 'assistant':
        return { role: 'assistant', content: item.text };
      case 'tool_result':
        return { role: 'tool', tool_call_id: item.callId, content: item.output };
      case 'provider':
        return item.item as ChatCompletionMessageParam;
    }
  });
  return [{ role: 'system', content: instructions }, ...history];
}

function toTools(specs: readonly ToolSpec[]): ChatCompletionTool[] {
  return specs.map((spec) => ({
    type: 'function',
    function: { name: spec.name, description: spec.description, parameters: { ...spec.parameters } },
  }));
}

function toToolChoice(choice: ToolChoice): ChatCompletionToolChoiceOption {
  if (typeof choice === 'string') return choice;
  return { type: 'function', function: { name: choice.name } };
}

/** Merges streamed tool-call fragments; some servers omit `index`, so fall back to the id. */
function mergeToolDeltas(calls: readonly PartialCall[], chunk: ChatCompletionChunk): PartialCall[] {
  const deltas = chunk.choices[0]?.delta?.tool_calls ?? [];
  return deltas.reduce<PartialCall[]>((acc, delta) => {
    const byIndex = typeof delta.index === 'number' ? delta.index : -1;
    const byId = delta.id ? acc.findIndex((call) => call.id === delta.id) : -1;
    const position = byIndex >= 0 && byIndex < acc.length ? byIndex : byId;
    if (position < 0 || (delta.id && acc[position]?.id && acc[position]?.id !== delta.id)) {
      return [...acc, { id: delta.id ?? `call_${acc.length + 1}`, name: delta.function?.name ?? '', args: delta.function?.arguments ?? '' }];
    }
    return acc.map((call, index) =>
      index === position
        ? {
            id: call.id || delta.id || '',
            name: call.name || delta.function?.name || '',
            args: call.args + (delta.function?.arguments ?? ''),
          }
        : call,
    );
  }, [...calls]);
}

/**
 * Reasoning arrives in fragments; consecutive fragments of one block (same type and index) are
 * joined so the block can be sent back whole with the tool calls, as OpenRouter expects.
 */
function mergeReasoning(blocks: readonly ReasoningDetail[], fragments: readonly ReasoningDetail[]): ReasoningDetail[] {
  return fragments.reduce<ReasoningDetail[]>((acc, fragment) => {
    const position = acc.findIndex((block) => block.type === fragment.type && block.index === fragment.index);
    if (position < 0) return [...acc, { ...fragment }];
    const block = acc[position]!;
    const joined: ReasoningDetail = {
      ...block,
      ...fragment,
      ...(block.text !== undefined || fragment.text !== undefined ? { text: (block.text ?? '') + (fragment.text ?? '') } : {}),
      ...(block.summary !== undefined || fragment.summary !== undefined ? { summary: (block.summary ?? '') + (fragment.summary ?? '') } : {}),
    };
    return acc.map((item, index) => (index === position ? joined : item));
  }, [...blocks]);
}

/** Chat Completions streaming — used for Ollama, OpenRouter and other OpenAI-compatible servers. */
export class ChatCompletionsProvider implements ChatProvider {
  readonly supportsHostedWebSearch = false;
  readonly supportsVision: boolean;
  readonly model: string;
  readonly name: string;
  /** Set after the model refused to work without reasoning: later requests use the fallback directly. */
  private reasoningRequired = false;

  constructor(private readonly options: ChatCompletionsProviderOptions) {
    this.model = options.model;
    this.name = options.name;
    this.supportsVision = options.supportsVision;
  }

  /** Calls the API with the configured extras; once, switches to the reasoning fallback if the model demands it. */
  private async withExtras<T>(extras: Record<string, unknown> | undefined, call: (extras: Record<string, unknown>) => Promise<T>): Promise<T> {
    const fallback = this.options.reasoningFallback;
    if (this.reasoningRequired && fallback) return call(fallback);
    try {
      return await call(extras ?? {});
    } catch (error) {
      if (!fallback || !isReasoningRequired(error)) throw error;
      this.reasoningRequired = true;
      return call(fallback);
    }
  }

  async *streamTurn(request: TurnRequest): AsyncIterable<ProviderEvent> {
    const base = {
      model: this.model,
      messages: toMessages(request.instructions, request.items, this.supportsVision),
      stream: true,
      ...(request.tools.length > 0 ? { tools: toTools(request.tools), tool_choice: toToolChoice(request.toolChoice) } : {}),
    };
    const stream = await this.withExtras(this.options.requestExtras, (extras) =>
      this.options.client.chat.completions.create({ ...base, ...extras } as ChatCompletionCreateParamsStreaming, { signal: request.signal }),
    );
    let text = '';
    let calls: PartialCall[] = [];
    let reasoning: ReasoningDetail[] = [];
    for await (const chunk of stream) {
      const delta = chunk.choices[0]?.delta;
      if (delta?.content) {
        text += delta.content;
        yield { type: 'text_delta', text: delta.content };
      }
      // the model's thinking never reaches the reply; it is kept only to replay with tool calls
      const details = (delta as { reasoning_details?: ReasoningDetail[] } | undefined)?.reasoning_details;
      if (details?.length) reasoning = mergeReasoning(reasoning, details);
      calls = mergeToolDeltas(calls, chunk);
    }
    const complete = calls.filter((call) => call.name);
    for (const call of complete) {
      yield { type: 'tool_call', callId: call.id, name: call.name, argsJson: call.args || '{}' };
    }
    if (complete.length === 0) {
      yield { type: 'done', finish: 'stop', replayItems: [{ type: 'assistant', text }] };
      return;
    }
    const assistant = {
      role: 'assistant',
      content: text || null,
      tool_calls: complete.map((call) => ({
        id: call.id,
        type: 'function',
        function: { name: call.name, arguments: call.args || '{}' },
      })),
      ...(reasoning.length > 0 ? { reasoning_details: reasoning } : {}),
    } as ChatCompletionMessageParam;
    yield { type: 'done', finish: 'tool_calls', replayItems: [{ type: 'provider', provider: PROVIDER, item: assistant }] };
  }

  async complete(request: CompleteRequest): Promise<string> {
    const base = {
      model: request.light && this.options.lightModel ? this.options.lightModel : this.model,
      messages: [
        { role: 'system', content: request.instructions },
        { role: 'user', content: request.prompt },
      ],
    };
    const response = await this.withExtras(this.options.completeExtras, (extras) =>
      this.options.client.chat.completions.create({ ...base, ...extras } as ChatCompletionCreateParamsNonStreaming, { signal: request.signal }),
    );
    return (response.choices[0]?.message?.content ?? '').trim();
  }
}
