/** Public API shapes — the contract in docs/API.md. Keep in sync with the client. */

export interface User {
  id: string;
  name: string;
  email: string;
  createdAt: string;
}

export type AttachmentKind = 'image' | 'document' | 'audio' | 'video';

export interface Attachment {
  id: string;
  kind: AttachmentKind;
  name: string;
  mime: string;
  size: number;
  url: string;
  width?: number;
  height?: number;
  durationMs?: number;
  frames?: Attachment[];
  transcript?: string;
  generated?: boolean;
}

export type Source =
  | { type: 'web'; title: string; url: string; snippet?: string }
  | { type: 'document'; title: string; documentId: string; chunkIndex: number; snippet: string }
  | { type: 'chat'; title: string; chatId: string; snippet: string };

export type ToolName =
  | 'search_knowledge'
  | 'search_chats'
  | 'recent_chats'
  | 'read_chat'
  | 'web_search'
  | 'read_webpage'
  | 'generate_image'
  | 'remember'
  | 'schedule_task';

export interface ToolEvent {
  id: string;
  name: ToolName;
  status: 'running' | 'done' | 'error';
  label: string;
}

export type MessageStatus = 'complete' | 'error' | 'stopped';

export interface Message {
  id: string;
  chatId: string;
  role: 'user' | 'assistant';
  content: string;
  attachments: Attachment[];
  sources: Source[];
  tools: ToolEvent[];
  status: MessageStatus;
  createdAt: string;
}

export interface Chat {
  id: string;
  title: string;
  projectId: string | null;
  kind: 'chat' | 'task';
  pinned: boolean;
  unread: boolean;
  preview: string;
  createdAt: string;
  updatedAt: string;
}

export interface Project {
  id: string;
  name: string;
  description: string;
  instructions: string;
  chatCount: number;
  documentCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentItem {
  id: string;
  name: string;
  mime: string;
  size: number;
  projectId: string | null;
  status: 'processing' | 'ready' | 'error';
  error: string | null;
  chunkCount: number;
  charCount: number;
  createdAt: string;
}

export interface Memory {
  id: string;
  text: string;
  sourceChatId: string | null;
  createdAt: string;
}

export interface Task {
  id: string;
  title: string;
  prompt: string;
  cron: string;
  scheduleLabel: string;
  timezone: string;
  enabled: boolean;
  webSearch: boolean;
  projectId: string | null;
  chatId: string;
  lastRunAt: string | null;
  nextRunAt: string | null;
  lastStatus: 'success' | 'error' | 'running' | null;
  unreadRuns: number;
  createdAt: string;
}

export interface TaskRun {
  id: string;
  taskId: string;
  status: 'running' | 'success' | 'error';
  output: string;
  error: string | null;
  messageId: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface MessageOptions {
  webSearch?: boolean;
  image?: boolean;
  voice?: boolean;
}
