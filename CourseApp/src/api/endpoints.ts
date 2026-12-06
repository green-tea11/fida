import { absoluteUrl, authHeaders, getServerUrl, request, upload, UploadFile, ApiError } from './client';
import { streamRequest } from './sse';
import type {
  Attachment,
  Chat,
  DocumentItem,
  Memory,
  Message,
  Project,
  SearchResult,
  SendOptions,
  ServerConfig,
  Stats,
  StreamEvent,
  Task,
  TaskRun,
  User,
} from './types';

const q = (params: Record<string, string | number | undefined | null>) => {
  const parts = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  return parts.length ? `?${parts.join('&')}` : '';
};

export const api = {
  health: async (baseUrl: string): Promise<{ ok: boolean; version?: string; provider?: string }> => {
    const response = await fetch(`${baseUrl}/health`);
    if (!response.ok) throw new ApiError(response.status, 'health', `Сервер ответил ${response.status}`);
    return (await response.json()) as { ok: boolean };
  },
  config: () => request<ServerConfig>('GET', '/api/config'),

  auth: {
    register: (body: { name: string; email: string; password: string }) =>
      request<{ token: string; user: User }>('POST', '/api/auth/register', body),
    login: (body: { email: string; password: string }) =>
      request<{ token: string; user: User }>('POST', '/api/auth/login', body),
    logout: () => request<{ ok: boolean }>('POST', '/api/auth/logout'),
  },

  me: {
    get: () => request<{ user: User; stats: Stats }>('GET', '/api/me'),
    update: (body: { name: string }) => request<{ user: User }>('PATCH', '/api/me', body),
    remove: (password: string) => request<{ ok: boolean }>('DELETE', '/api/me', { password }),
  },

  projects: {
    list: () => request<Project[]>('GET', '/api/projects'),
    get: (id: string) => request<Project>('GET', `/api/projects/${id}`),
    create: (body: { name: string; description?: string; instructions?: string }) =>
      request<Project>('POST', '/api/projects', body),
    update: (id: string, body: Partial<Pick<Project, 'name' | 'description' | 'instructions'>>) =>
      request<Project>('PATCH', `/api/projects/${id}`, body),
    remove: (id: string) => request<{ ok: boolean }>('DELETE', `/api/projects/${id}`),
  },

  chats: {
    list: (params: { projectId?: string | 'none'; q?: string; limit?: number } = {}) =>
      request<Chat[]>('GET', `/api/chats${q(params)}`),
    create: (body: { projectId?: string | null; title?: string }) => request<Chat>('POST', '/api/chats', body),
    get: (id: string) => request<{ chat: Chat; messages: Message[] }>('GET', `/api/chats/${id}`),
    update: (id: string, body: Partial<Pick<Chat, 'title' | 'pinned' | 'projectId'>>) =>
      request<Chat>('PATCH', `/api/chats/${id}`, body),
    remove: (id: string) => request<{ ok: boolean }>('DELETE', `/api/chats/${id}`),
    send: (
      id: string,
      body: { text: string; attachmentIds: string[]; options: SendOptions },
      signal: AbortSignal,
      onEvent: (event: StreamEvent) => void,
    ) => streamRequest({ path: `/api/chats/${id}/messages`, body, signal, onEvent }),
    regenerate: (id: string, signal: AbortSignal, onEvent: (event: StreamEvent) => void) =>
      streamRequest({ path: `/api/chats/${id}/regenerate`, signal, onEvent }),
  },

  files: {
    upload: (file: UploadFile) => upload<Attachment>('/api/files', file),
    uploadVideo: (file: UploadFile) => upload<Attachment>('/api/files/video', file),
  },

  documents: {
    list: (projectId?: string | 'none') => request<DocumentItem[]>('GET', `/api/documents${q({ projectId })}`),
    upload: (file: UploadFile, projectId?: string | null) =>
      upload<DocumentItem>('/api/documents', file, projectId ? { projectId } : {}),
    remove: (id: string) => request<{ ok: boolean }>('DELETE', `/api/documents/${id}`),
    search: (body: { query: string; projectId?: string; limit?: number }) =>
      request<{ results: SearchResult[] }>('POST', '/api/search', body),
  },

  memories: {
    list: () => request<Memory[]>('GET', '/api/memories'),
    create: (text: string) => request<Memory>('POST', '/api/memories', { text }),
    remove: (id: string) => request<{ ok: boolean }>('DELETE', `/api/memories/${id}`),
  },

  tasks: {
    list: () => request<Task[]>('GET', '/api/tasks'),
    get: (id: string) => request<{ task: Task; runs: TaskRun[] }>('GET', `/api/tasks/${id}`),
    create: (body: TaskInput) => request<Task>('POST', '/api/tasks', body),
    update: (id: string, body: Partial<TaskInput>) => request<Task>('PATCH', `/api/tasks/${id}`, body),
    remove: (id: string) => request<{ ok: boolean }>('DELETE', `/api/tasks/${id}`),
    // запуск задачи ждёт ответ модели, поэтому лимит ожидания здесь больше обычного
    run: (id: string) => request<TaskRun>('POST', `/api/tasks/${id}/run`, undefined, undefined, 300_000),
    markRead: (id: string) => request<{ ok: boolean }>('POST', `/api/tasks/${id}/read`),
  },

  voice: {
    transcribe: (file: UploadFile) => upload<{ text: string }>('/api/voice/transcribe', file),
    /** Ссылка на озвучку не годится (нужен POST), поэтому возвращаем ответ целиком. */
    speak: async (text: string): Promise<Response> => {
      const response = await fetch(`${getServerUrl()}/api/voice/speak`, {
        method: 'POST',
        headers: { ...authHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      if (!response.ok) throw new ApiError(response.status, 'speech', 'Синтез речи недоступен');
      return response;
    },
  },

  fileUrl: absoluteUrl,
};

export interface TaskInput {
  title: string;
  prompt: string;
  cron: string;
  timezone?: string;
  enabled?: boolean;
  webSearch?: boolean;
  projectId?: string | null;
}
