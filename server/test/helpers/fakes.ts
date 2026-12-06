import pino from 'pino';
import type {
  AudioService,
  ChatProvider,
  CompleteRequest,
  Embedder,
  ImageService,
  ProviderEvent,
  TurnRequest,
} from '../../src/llm/types';
import type { WebSearchFn } from '../../src/web/duckduckgo';

export const silentLogger = pino({ level: 'silent' });

/** One scripted model step: events to stream (a final `done` is added automatically). */
export type ScriptStep = Exclude<ProviderEvent, { type: 'done' }>[];

export function text(value: string): ScriptStep {
  return value.split(/(?<= )/).map((piece) => ({ type: 'text_delta', text: piece }));
}

export function call(name: string, args: Record<string, unknown>, callId = `call_${name}`): ScriptStep {
  return [{ type: 'tool_call', callId, name, argsJson: JSON.stringify(args) }];
}

/**
 * A chat provider that replays scripted steps. When the script runs out it answers with
 * `fallbackText`, so long conversations keep working in integration tests.
 */
export class FakeProvider implements ChatProvider {
  readonly name = 'fake';
  readonly model = 'fake-model';
  readonly requests: TurnRequest[] = [];
  readonly completions: CompleteRequest[] = [];
  private steps: ScriptStep[];

  constructor(
    steps: ScriptStep[] = [],
    readonly supportsHostedWebSearch = false,
    readonly supportsVision = true,
    private readonly fallbackText = 'Готово.',
  ) {
    this.steps = [...steps];
  }

  enqueue(...steps: ScriptStep[]): void {
    this.steps = [...this.steps, ...steps];
  }

  async *streamTurn(request: TurnRequest): AsyncIterable<ProviderEvent> {
    this.requests.push(request);
    const [step, ...rest] = this.steps;
    this.steps = rest;
    const events = step ?? text(this.fallbackText);
    for (const event of events) {
      if (request.signal.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
      yield event;
    }
    const hasCalls = events.some((event) => event.type === 'tool_call');
    const replyText = events.flatMap((event) => (event.type === 'text_delta' ? [event.text] : [])).join('');
    yield {
      type: 'done',
      finish: hasCalls ? 'tool_calls' : 'stop',
      replayItems: hasCalls ? [{ type: 'provider', provider: 'fake', item: events }] : [{ type: 'assistant', text: replyText }],
    };
  }

  async complete(request: CompleteRequest): Promise<string> {
    this.completions.push(request);
    return '«Тестовый чат».';
  }
}

/** Deterministic embeddings: hashed character trigrams, so similar texts get similar vectors. */
export class FakeEmbedder implements Embedder {
  readonly model = 'fake-embed';
  calls = 0;

  async embed(texts: readonly string[]): Promise<Float32Array[]> {
    this.calls += 1;
    return texts.map((value) => {
      const vector = new Float32Array(64);
      const clean = value.toLowerCase().replace(/\s+/g, ' ');
      for (let i = 0; i + 3 <= clean.length; i += 1) {
        let hash = 0;
        for (const char of clean.slice(i, i + 3)) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
        vector[hash % 64] = (vector[hash % 64] ?? 0) + 1;
      }
      return vector;
    });
  }
}

// 1×1 transparent PNG.
export const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

export const fakeImages: ImageService = {
  async generate() {
    return { data: PNG_1X1, mime: 'image/png' };
  },
};

export const fakeAudio: AudioService = {
  async transcribe() {
    return 'Расшифрованный текст';
  },
  async speak() {
    return Buffer.from('ID3-fake-mp3');
  },
};

export const fakeWebSearch: WebSearchFn = async (query) => [
  { title: `Результат: ${query}`, url: 'https://example.com/news', snippet: 'Свежая новость про тенге' },
];
