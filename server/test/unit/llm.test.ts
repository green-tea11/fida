import type OpenAI from 'openai';
import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../../src/config';
import { ChatCompletionsProvider } from '../../src/llm/chat-completions';
import { createAiServices } from '../../src/llm/factory';
import { OpenAiResponsesProvider } from '../../src/llm/openai-responses';
import { createOpenAiAudio, createOpenAiImages, OpenAiCompatibleEmbedder } from '../../src/llm/services';
import type { ProviderEvent, TurnRequest } from '../../src/llm/types';

async function* stream<T>(items: T[]): AsyncIterable<T> {
  for (const item of items) yield item;
}

async function collect(iterable: AsyncIterable<ProviderEvent>): Promise<ProviderEvent[]> {
  const events: ProviderEvent[] = [];
  for await (const event of iterable) events.push(event);
  return events;
}

const baseRequest: TurnRequest = {
  instructions: 'Будь полезным',
  items: [
    { type: 'user', text: 'Что на фото?', images: [{ dataUrl: 'data:image/png;base64,AAA' }] },
    { type: 'assistant', text: 'Кот' },
    { type: 'tool_result', callId: 'c1', name: 'remember', output: 'ok' },
  ],
  tools: [{ name: 'remember', description: 'd', parameters: { type: 'object', properties: {} } }],
  hostedWebSearch: true,
  toolChoice: { name: 'remember' },
  signal: new AbortController().signal,
};

describe('OpenAI Responses provider', () => {
  it('maps streamed events, tool calls, hosted search and citations', async () => {
    const output = [{ type: 'function_call', call_id: 'call_1', name: 'remember', arguments: '{"fact":"x"}' }];
    const create = vi.fn(async () =>
      stream([
        { type: 'response.output_item.added', item: { type: 'web_search_call', id: 'ws1' } },
        { type: 'response.output_item.done', item: { type: 'web_search_call', id: 'ws1', action: { type: 'search', query: 'тенге' } } },
        { type: 'response.output_text.delta', delta: 'Курс ' },
        { type: 'response.output_text.delta', delta: '' },
        { type: 'response.output_text.annotation.added', annotation: { type: 'url_citation', url: 'https://nbk.kz', title: '' } },
        { type: 'response.output_item.done', item: output[0] },
        { type: 'response.output_item.done', item: { type: 'message' } },
        { type: 'response.in_progress' },
        { type: 'response.completed', response: { output } },
      ]),
    );
    const client = { responses: { create } } as unknown as OpenAI;
    const provider = new OpenAiResponsesProvider({ client, model: 'gpt-6.1-terra', lightModel: 'gpt-6-luna', reasoningEffort: 'low' });
    const events = await collect(provider.streamTurn(baseRequest));
    expect(events).toEqual([
      { type: 'web_search', id: 'ws1', status: 'running' },
      { type: 'web_search', id: 'ws1', status: 'done', query: 'тенге' },
      { type: 'text_delta', text: 'Курс ' },
      { type: 'citation', url: 'https://nbk.kz', title: 'https://nbk.kz' },
      { type: 'tool_call', callId: 'call_1', name: 'remember', argsJson: '{"fact":"x"}' },
      { type: 'done', finish: 'tool_calls', replayItems: [{ type: 'provider', provider: 'openai', item: output[0] }] },
    ]);
    const params = (create.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
    expect(params).toMatchObject({ model: 'gpt-6.1-terra', store: false, stream: true, tool_choice: { type: 'function', name: 'remember' } });
    expect((params.tools as { type: string }[]).map((tool) => tool.type)).toEqual(['web_search', 'function']);
    const input = params.input as Record<string, unknown>[];
    expect(input[0]).toMatchObject({ role: 'user', content: [{ type: 'input_text' }, { type: 'input_image', image_url: 'data:image/png;base64,AAA' }] });
    expect(input[2]).toEqual({ type: 'function_call_output', call_id: 'c1', output: 'ok' });
  });

  it('throws on failed responses and answers simple completions', async () => {
    const failing = { responses: { create: async () => stream([{ type: 'response.failed', response: { error: { message: 'quota' } } }]) } } as unknown as OpenAI;
    const provider = new OpenAiResponsesProvider({ client: failing, model: 'm', lightModel: 'l', reasoningEffort: 'low' });
    await expect(collect(provider.streamTurn({ ...baseRequest, tools: [], hostedWebSearch: false }))).rejects.toThrow('quota');

    const errored = { responses: { create: async () => stream([{ type: 'error', message: 'boom' }]) } } as unknown as OpenAI;
    await expect(collect(new OpenAiResponsesProvider({ client: errored, model: 'm', lightModel: 'l', reasoningEffort: 'low' }).streamTurn(baseRequest))).rejects.toThrow('boom');

    const create = vi.fn(async () => ({ output_text: '  Название  ' }));
    const simple = new OpenAiResponsesProvider({ client: { responses: { create } } as unknown as OpenAI, model: 'm', lightModel: 'light', reasoningEffort: 'low' });
    expect(await simple.complete({ instructions: 'i', prompt: 'p', light: true })).toBe('Название');
    expect((create.mock.calls[0] as unknown[])[0]).toMatchObject({ model: 'light', reasoning: { effort: 'none' } });
  });
});

describe('Chat Completions provider', () => {
  const chunk = (delta: Record<string, unknown>) => ({ choices: [{ delta }] });

  it('streams text and merges tool call fragments', async () => {
    const create = vi.fn(async () =>
      stream([
        chunk({ content: 'Сейчас ' }),
        chunk({ tool_calls: [{ index: 0, id: 'a', function: { name: 'search_knowledge', arguments: '{"que' } }] }),
        chunk({ tool_calls: [{ index: 0, function: { arguments: 'ry":"x"}' } }] }),
        chunk({ tool_calls: [{ id: 'b', function: { name: 'remember', arguments: '{}' } }] }),
        { choices: [] },
      ]),
    );
    const provider = new ChatCompletionsProvider({ client: { chat: { completions: { create } } } as unknown as OpenAI, model: 'qwen', name: 'ollama', supportsVision: false });
    const events = await collect(provider.streamTurn({ ...baseRequest, toolChoice: 'auto' }));
    expect(events.slice(0, 3)).toEqual([
      { type: 'text_delta', text: 'Сейчас ' },
      { type: 'tool_call', callId: 'a', name: 'search_knowledge', argsJson: '{"query":"x"}' },
      { type: 'tool_call', callId: 'b', name: 'remember', argsJson: '{}' },
    ]);
    expect(events[3]).toMatchObject({ type: 'done', finish: 'tool_calls' });
    const params = (create.mock.calls[0] as unknown[])[0] as { messages: { role: string; content: unknown }[]; tool_choice: unknown };
    expect(params.messages[0]).toEqual({ role: 'system', content: 'Будь полезным' });
    expect(params.messages[1]).toEqual({ role: 'user', content: 'Что на фото?' });
    expect(params.tool_choice).toBe('auto');
  });

  it('sends images to vision models and finishes plain answers', async () => {
    const create = vi.fn(async () => stream([chunk({ content: 'Кот' })]));
    const provider = new ChatCompletionsProvider({ client: { chat: { completions: { create } } } as unknown as OpenAI, model: 'qwen-vl', name: 'ollama', supportsVision: true });
    const events = await collect(provider.streamTurn({ ...baseRequest, tools: [] }));
    expect(events.at(-1)).toEqual({ type: 'done', finish: 'stop', replayItems: [{ type: 'assistant', text: 'Кот' }] });
    const params = (create.mock.calls[0] as unknown[])[0] as { messages: { content: unknown }[]; tools?: unknown };
    expect(params.messages[1]!.content).toEqual([
      { type: 'text', text: 'Что на фото?' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,AAA' } },
    ]);
    expect(params.tools).toBeUndefined();

    const complete = vi.fn(async () => ({ choices: [{ message: { content: ' Ответ ' } }] }));
    const simple = new ChatCompletionsProvider({ client: { chat: { completions: { create: complete } } } as unknown as OpenAI, model: 'q', name: 'ollama', supportsVision: false });
    expect(await simple.complete({ instructions: 'i', prompt: 'p' })).toBe('Ответ');
  });

  it('sends extra options, hides reasoning from the reply and replays it between tool calls', async () => {
    const create = vi.fn(async () =>
      stream([
        chunk({ reasoning: 'Ду', reasoning_details: [{ type: 'reasoning.text', text: 'Ду', index: 0, format: 'f' }] }),
        chunk({ reasoning: 'маю', reasoning_details: [{ type: 'reasoning.text', text: 'маю', index: 0 }] }),
        chunk({ tool_calls: [{ index: 0, id: 'a', function: { name: 'remember', arguments: '{}' } }] }),
      ]),
    );
    const client = { chat: { completions: { create } } } as unknown as OpenAI;
    const provider = new ChatCompletionsProvider({
      client,
      model: 'deepseek/flash',
      lightModel: 'deepseek/lite',
      name: 'openrouter',
      supportsVision: true,
      requestExtras: { reasoning: { effort: 'low' } },
      completeExtras: { reasoning: { enabled: false } },
    });
    const events = await collect(provider.streamTurn({ ...baseRequest, toolChoice: 'auto' }));
    expect(events.some((event) => event.type === 'text_delta')).toBe(false);
    const params = (create.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
    expect(params.reasoning).toEqual({ effort: 'low' });
    const done = events.at(-1) as Extract<ProviderEvent, { type: 'done' }>;
    expect(done.replayItems[0]).toMatchObject({
      type: 'provider',
      item: { role: 'assistant', reasoning_details: [{ type: 'reasoning.text', text: 'Думаю', index: 0, format: 'f' }] },
    });

    const titles = vi.fn(async () => ({ choices: [{ message: { content: 'Название' } }] }));
    const light = new ChatCompletionsProvider({
      client: { chat: { completions: { create: titles } } } as unknown as OpenAI,
      model: 'deepseek/flash',
      lightModel: 'deepseek/lite',
      name: 'openrouter',
      supportsVision: false,
      completeExtras: { reasoning: { enabled: false } },
    });
    expect(await light.complete({ instructions: 'i', prompt: 'p', light: true })).toBe('Название');
    expect((titles.mock.calls[0] as unknown[])[0]).toMatchObject({ model: 'deepseek/lite', reasoning: { enabled: false } });
  });

  it('switches reasoning on for models that refuse to answer without it, and remembers that', async () => {
    const mandatory = Object.assign(new Error('400 Reasoning is mandatory for this endpoint and cannot be disabled.'), { status: 400 });
    const create = vi
      .fn()
      .mockRejectedValueOnce(mandatory)
      .mockResolvedValueOnce(stream([chunk({ content: 'Ответ' })]))
      .mockResolvedValueOnce({ choices: [{ message: { content: 'Название' } }] });
    const provider = new ChatCompletionsProvider({
      client: { chat: { completions: { create } } } as unknown as OpenAI,
      model: 'z-ai/glm',
      name: 'openrouter',
      supportsVision: false,
      requestExtras: { reasoning: { enabled: false } },
      completeExtras: { reasoning: { enabled: false } },
      reasoningFallback: { reasoning: { effort: 'low' } },
    });
    const events = await collect(provider.streamTurn({ ...baseRequest, tools: [] }));
    expect(events[0]).toEqual({ type: 'text_delta', text: 'Ответ' });
    expect(((create.mock.calls[1] as unknown[])[0] as { reasoning: unknown }).reasoning).toEqual({ effort: 'low' });
    // the next request goes straight to the working settings, without a failed attempt
    await provider.complete({ instructions: 'i', prompt: 'p' });
    expect(create).toHaveBeenCalledTimes(3);
    expect(((create.mock.calls[2] as unknown[])[0] as { reasoning: unknown }).reasoning).toEqual({ effort: 'low' });
  });
});

describe('OpenAI-compatible services', () => {
  it('embeds in ordered batches', async () => {
    const create = vi.fn(async ({ input }: { input: string[] }) => ({
      data: input.map((_, index) => ({ index, embedding: [index, 1] })).reverse(),
    }));
    const embedder = new OpenAiCompatibleEmbedder({ embeddings: { create } } as unknown as OpenAI, 'bge-m3');
    const vectors = await embedder.embed(Array.from({ length: 70 }, (_, i) => `t${i}`));
    expect(vectors).toHaveLength(70);
    expect(create).toHaveBeenCalledTimes(2);
    expect(Array.from(vectors[1]!)).toEqual([1, 1]);
  });

  it('transcribes, speaks and generates images', async () => {
    const client = {
      audio: { transcriptions: { create: vi.fn(async () => ({ text: ' привет ' })) } },
      chat: { completions: { create: vi.fn(async () => ({ choices: [{ message: { audio: { data: Buffer.from('mp3').toString('base64') } } }] })) } },
      images: { generate: vi.fn(async () => ({ data: [{ b64_json: Buffer.from('png').toString('base64') }] })) },
    } as unknown as OpenAI;
    const audio = createOpenAiAudio({ client, transcribeModel: 't', speechModel: 's', defaultVoice: 'alloy' });
    expect(await audio.transcribe(Buffer.from('x'), 'a.m4a', 'audio/m4a')).toBe('привет');
    expect((await audio.speak!('Привет')).toString()).toBe('mp3');
    const images = createOpenAiImages(client, 'gpt-image');
    expect(await images.generate('fox', '1024x1024')).toEqual({ data: Buffer.from('png'), mime: 'image/png' });

    const empty = { images: { generate: async () => ({ data: [] }) }, chat: { completions: { create: async () => ({ choices: [] }) } } } as unknown as OpenAI;
    await expect(createOpenAiImages(empty, 'm').generate('x', '1024x1024')).rejects.toThrow();
    await expect(createOpenAiAudio({ client: empty, transcribeModel: 't', speechModel: 's', defaultVoice: 'v' }).speak!('x')).rejects.toThrow();
  });

  it('builds services from configuration', () => {
    const local = createAiServices(loadConfig({ LLM_PROVIDER: 'ollama' }));
    expect(local.chat?.name).toBe('ollama');
    expect(local.chat?.supportsHostedWebSearch).toBe(false);
    expect(local.embedder?.model).toBe('bge-m3');
    expect(local.audio).toBeNull();
    expect(local.images).toBeNull();

    const cloud = createAiServices(loadConfig({ OPENAI_API_KEY: 'sk-test' }));
    expect(cloud.chat?.name).toBe('openai');
    expect(cloud.chat?.model).toBe('gpt-6.1-terra');
    expect(cloud.embedder?.model).toBe('text-embedding-3-small');
    expect(cloud.audio?.speak).toBeTypeOf('function');
    expect(cloud.images).not.toBeNull();

    expect(createAiServices(loadConfig({ LLM_PROVIDER: 'openai', EMBEDDING_PROVIDER: 'openai' })).chat).toBeNull();

    // OpenRouter: chat, vision, embeddings and pictures through one key; voice needs ffmpeg (see openrouter.test.ts)
    const router = createAiServices(loadConfig({ OPENROUTER_API_KEY: 'sk-or-test' }));
    expect(router.chat?.name).toBe('openrouter');
    expect(router.chat?.supportsVision).toBe(true);
    expect(router.chat?.supportsHostedWebSearch).toBe(false);
    expect(router.embedder?.model).toBe('qwen/qwen3-embedding-8b');
    expect(router.images).not.toBeNull();
    expect(createAiServices(loadConfig({ LLM_PROVIDER: 'openrouter', EMBEDDING_PROVIDER: 'openrouter' })).chat).toBeNull();
  });
});

describe('configuration', () => {
  it('applies defaults, picks providers and rejects invalid values', () => {
    const config = loadConfig({ OLLAMA_BASE_URL: 'http://h:11434///', PORT: '9000', OLLAMA_VISION: 'yes', OPENAI_API_KEY: '' });
    expect(config).toMatchObject({ port: 9000, llmProvider: 'ollama', ollamaBaseUrl: 'http://h:11434', ollamaVision: true, openaiApiKey: null });
    expect(() => loadConfig({ PORT: 'abc' })).toThrow(/PORT/);
  });

  it('picks OpenRouter automatically when it is the only key, OpenAI when both are set', () => {
    expect(loadConfig({ OPENROUTER_API_KEY: 'sk-or-test' })).toMatchObject({
      llmProvider: 'openrouter',
      embeddingProvider: 'openrouter',
      openrouterApiKey: 'sk-or-test',
    });
    expect(loadConfig({ OPENROUTER_API_KEY: 'sk-or-test', OPENAI_API_KEY: 'sk-test' }).llmProvider).toBe('openai');
    expect(() => loadConfig({ OPENROUTER_REASONING: 'maximum' })).toThrow(/OPENROUTER_REASONING/);
  });
});
