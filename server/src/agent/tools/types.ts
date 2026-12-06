import type { DocumentScope } from '../../db/repositories/documents';
import type { ToolSpec } from '../../llm/types';
import type { Source, ToolName } from '../../types';

export interface ToolContext {
  userId: string;
  chatId: string;
  projectId: string | null;
  scope: DocumentScope;
  timezone: string;
  signal: AbortSignal;
}

export interface CitedItem {
  source: Source;
  /** Text shown to the model under the source number. */
  body: string;
}

export interface ToolOutcome {
  output?: string;
  cited?: CitedItem[];
  attachmentIds?: string[];
}

export interface AgentTool {
  name: ToolName;
  spec: ToolSpec;
  /** Short Russian line for the UI, e.g. «Ищу в документах: «договор»». */
  label(args: Record<string, unknown>, context: ToolContext): string;
  run(args: Record<string, unknown>, context: ToolContext): Promise<ToolOutcome>;
}

export function stringArg(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  return typeof value === 'string' ? value.trim() : '';
}

export function quoted(text: string, max = 60): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return `«${clean.length > max ? `${clean.slice(0, max - 1)}…` : clean}»`;
}
