/**
 * Provider-neutral conversation format. The agent works only with these types; each provider
 * translates them to its wire format (OpenAI Responses API, Chat Completions for Ollama).
 */

export interface ImageInput {
  dataUrl: string;
}

export type TranscriptItem =
  | { type: 'user'; text: string; images: ImageInput[] }
  | { type: 'assistant'; text: string }
  | { type: 'tool_result'; callId: string; name: string; output: string }
  /** Opaque provider output replayed verbatim within one agent turn (reasoning, tool calls). */
  | { type: 'provider'; provider: string; item: unknown };

export interface JsonSchema {
  type: 'object';
  properties: Record<string, unknown>;
  required?: string[];
  additionalProperties?: boolean;
}

export interface ToolSpec {
  name: string;
  description: string;
  parameters: JsonSchema;
}

export type ToolChoice = 'auto' | 'required' | 'none' | { name: string };

export interface TurnRequest {
  instructions: string;
  items: readonly TranscriptItem[];
  tools: readonly ToolSpec[];
  /** Ask the provider to expose its built-in web search, when it has one. */
  hostedWebSearch: boolean;
  toolChoice: ToolChoice;
  signal: AbortSignal;
}

export interface ToolCall {
  callId: string;
  name: string;
  argsJson: string;
}

export type ProviderEvent =
  | { type: 'text_delta'; text: string }
  | ({ type: 'tool_call' } & ToolCall)
  | { type: 'web_search'; id: string; status: 'running' | 'done'; query?: string }
  | { type: 'citation'; url: string; title: string }
  | { type: 'done'; finish: 'stop' | 'tool_calls'; replayItems: TranscriptItem[] };

export interface CompleteRequest {
  instructions: string;
  prompt: string;
  /** Use the cheaper model when the provider has one. */
  light?: boolean;
  signal?: AbortSignal;
}

export interface ChatProvider {
  readonly name: string;
  readonly model: string;
  readonly supportsHostedWebSearch: boolean;
  readonly supportsVision: boolean;
  streamTurn(request: TurnRequest): AsyncIterable<ProviderEvent>;
  complete(request: CompleteRequest): Promise<string>;
}

export interface Embedder {
  readonly model: string;
  embed(texts: readonly string[], signal?: AbortSignal): Promise<Float32Array[]>;
}

export interface AudioService {
  transcribe(audio: Buffer, fileName: string, mime: string): Promise<string>;
  /** null when speech synthesis is not configured. */
  speak: ((text: string, voice?: string, signal?: AbortSignal) => Promise<Buffer>) | null;
}

export interface ImageService {
  generate(prompt: string, size: ImageSize): Promise<{ data: Buffer; mime: string }>;
}

export type ImageSize = '1024x1024' | '1536x1024' | '1024x1536';
