import type OpenAI from 'openai';
import type {
  ResponseInputItem,
  ResponseOutputItem,
  ResponseStreamEvent,
  Tool,
  ResponseCreateParamsStreaming,
} from 'openai/resources/responses/responses';
import type { ReasoningEffort } from 'openai/resources/shared';
import type {
  ChatProvider,
  CompleteRequest,
  ProviderEvent,
  ToolChoice,
  ToolSpec,
  TranscriptItem,
  TurnRequest,
} from './types';

const PROVIDER = 'openai';

export interface ResponsesProviderOptions {
  client: OpenAI;
  model: string;
  lightModel: string;
  reasoningEffort: ReasoningEffort;
}

function toInput(items: readonly TranscriptItem[]): ResponseInputItem[] {
  return items.map((item): ResponseInputItem => {
    switch (item.type) {
      case 'user':
        return {
          role: 'user',
          content: [
            { type: 'input_text', text: item.text },
            ...item.images.map((image) => ({ type: 'input_image' as const, image_url: image.dataUrl, detail: 'auto' as const })),
          ],
        };
      case 'assistant':
        return { role: 'assistant', content: item.text };
      case 'tool_result':
        return { type: 'function_call_output', call_id: item.callId, output: item.output };
      case 'provider':
        return item.item as ResponseInputItem;
    }
  });
}

function toTools(specs: readonly ToolSpec[], hostedWebSearch: boolean): Tool[] {
  const functions: Tool[] = specs.map((spec) => ({
    type: 'function',
    name: spec.name,
    description: spec.description,
    parameters: { ...spec.parameters },
    strict: false,
  }));
  return hostedWebSearch ? [{ type: 'web_search' }, ...functions] : functions;
}

function toToolChoice(choice: ToolChoice): ResponseCreateParamsStreaming['tool_choice'] {
  if (typeof choice === 'string') return choice;
  return { type: 'function', name: choice.name };
}

function webSearchQuery(item: ResponseOutputItem): string | undefined {
  if (item.type !== 'web_search_call') return undefined;
  const action = item.action;
  if (action?.type !== 'search') return undefined;
  return action.query ?? action.queries?.[0];
}

/** Maps one stream event to neutral events; `state` collects what the final `done` needs. */
function mapEvent(event: ResponseStreamEvent, state: { toolCalls: number }): ProviderEvent[] {
  switch (event.type) {
    case 'response.output_text.delta':
      return event.delta ? [{ type: 'text_delta', text: event.delta }] : [];
    case 'response.output_item.added':
      return event.item.type === 'web_search_call'
        ? [{ type: 'web_search', id: event.item.id, status: 'running' }]
        : [];
    case 'response.output_item.done': {
      const item = event.item;
      if (item.type === 'function_call') {
        state.toolCalls += 1;
        return [{ type: 'tool_call', callId: item.call_id, name: item.name, argsJson: item.arguments || '{}' }];
      }
      if (item.type === 'web_search_call') {
        return [{ type: 'web_search', id: item.id, status: 'done', query: webSearchQuery(item) }];
      }
      return [];
    }
    case 'response.output_text.annotation.added': {
      const annotation = event.annotation;
      if (annotation && annotation.type === 'url_citation') {
        return [{ type: 'citation', url: annotation.url, title: annotation.title || annotation.url }];
      }
      return [];
    }
    case 'response.completed':
    case 'response.incomplete':
      return [
        {
          type: 'done',
          finish: state.toolCalls > 0 ? 'tool_calls' : 'stop',
          replayItems: event.response.output.map((item) => ({ type: 'provider', provider: PROVIDER, item })),
        },
      ];
    case 'response.failed':
      throw new Error(event.response.error?.message ?? 'Модель не смогла ответить');
    case 'error':
      throw new Error(event.message || 'Ошибка OpenAI');
    default:
      return [];
  }
}

/** OpenAI Responses API — required for tool calls on GPT-6 models; also gives hosted web search. */
export class OpenAiResponsesProvider implements ChatProvider {
  readonly name = PROVIDER;
  readonly supportsHostedWebSearch = true;
  readonly supportsVision = true;
  readonly model: string;

  constructor(private readonly options: ResponsesProviderOptions) {
    this.model = options.model;
  }

  async *streamTurn(request: TurnRequest): AsyncIterable<ProviderEvent> {
    const tools = toTools(request.tools, request.hostedWebSearch);
    const stream = await this.options.client.responses.create(
      {
        model: this.options.model,
        instructions: request.instructions,
        input: toInput(request.items),
        stream: true,
        store: false,
        include: ['reasoning.encrypted_content'],
        reasoning: { effort: this.options.reasoningEffort },
        ...(tools.length > 0 ? { tools, tool_choice: toToolChoice(request.toolChoice) } : {}),
      },
      { signal: request.signal },
    );
    const state = { toolCalls: 0 };
    for await (const event of stream) {
      yield* mapEvent(event, state);
    }
  }

  async complete(request: CompleteRequest): Promise<string> {
    const response = await this.options.client.responses.create(
      {
        model: request.light ? this.options.lightModel : this.options.model,
        instructions: request.instructions,
        input: request.prompt,
        store: false,
        reasoning: { effort: 'none' },
      },
      { signal: request.signal },
    );
    return response.output_text.trim();
  }
}
