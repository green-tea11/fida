import type { UrlSigner } from './auth/tokens';
import type { Repos } from './db/repositories';
import type { ChatRow } from './db/repositories/chats';
import type { DocumentRow } from './db/repositories/documents';
import type { StoredFile } from './db/repositories/files';
import type { MemoryRow } from './db/repositories/memories';
import type { StoredMessage } from './db/repositories/messages';
import type { ProjectRow } from './db/repositories/projects';
import type { TaskRow, TaskRunRow } from './db/repositories/tasks';
import type { UserRow } from './db/repositories/users';
import { describeCron, nextRunAt } from './scheduler/cron';
import type { Attachment, Chat, DocumentItem, Memory, Message, Project, Task, TaskRun, User } from './types';
import { toIso, truncate, type Clock } from './util/common';

/** Converts database rows into the public API shapes (docs/API.md). */
export class Serializer {
  constructor(
    private readonly repos: Repos,
    private readonly signer: UrlSigner,
    private readonly clock: Clock,
  ) {}

  user(row: UserRow): User {
    return { id: row.id, name: row.name, email: row.email, createdAt: row.created_at };
  }

  project(row: ProjectRow): Project {
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      instructions: row.instructions,
      chatCount: row.chat_count,
      documentCount: row.document_count,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  chat(row: ChatRow): Chat {
    return {
      id: row.id,
      title: row.title,
      projectId: row.project_id,
      kind: row.kind,
      pinned: row.pinned === 1,
      unread: row.unread === 1,
      preview: truncate(row.preview ?? '', 120),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  attachment(file: StoredFile): Attachment {
    const frames = (file.meta.frames ?? [])
      .map((id) => this.repos.files.byId(id))
      .filter((frame): frame is StoredFile => frame !== undefined && frame.userId === file.userId)
      .map((frame) => this.attachment(frame));
    return {
      id: file.id,
      kind: file.kind,
      name: file.name,
      mime: file.mime,
      size: file.size,
      url: this.signer.fileUrl(file.id, this.clock()),
      ...(file.width !== null ? { width: file.width } : {}),
      ...(file.height !== null ? { height: file.height } : {}),
      ...(file.durationMs !== null ? { durationMs: file.durationMs } : {}),
      ...(frames.length > 0 ? { frames } : {}),
      ...(file.meta.transcript ? { transcript: file.meta.transcript } : {}),
      ...(file.meta.generated ? { generated: true } : {}),
    };
  }

  attachments(userId: string, ids: readonly string[]): Attachment[] {
    return this.repos.files.getMany(userId, ids).map((file) => this.attachment(file));
  }

  message(message: StoredMessage): Message {
    return {
      id: message.id,
      chatId: message.chatId,
      role: message.role,
      content: message.content,
      attachments: this.attachments(message.userId, message.attachmentIds),
      sources: message.sources,
      tools: message.tools,
      status: message.status,
      createdAt: message.createdAt,
    };
  }

  document(row: DocumentRow): DocumentItem {
    return {
      id: row.id,
      name: row.name,
      mime: row.mime,
      size: row.size,
      projectId: row.project_id,
      status: row.status,
      error: row.error,
      chunkCount: row.chunk_count,
      charCount: row.char_count,
      createdAt: row.created_at,
    };
  }

  memory(row: MemoryRow): Memory {
    return { id: row.id, text: row.text, sourceChatId: row.source_chat_id, createdAt: row.created_at };
  }

  task(row: TaskRow): Task {
    const next = row.enabled === 1 ? nextRunAt(row.cron, row.timezone, this.clock()) : null;
    return {
      id: row.id,
      title: row.title,
      prompt: row.prompt,
      cron: row.cron,
      scheduleLabel: describeCron(row.cron),
      timezone: row.timezone,
      enabled: row.enabled === 1,
      webSearch: row.web_search === 1,
      projectId: row.project_id,
      chatId: row.chat_id ?? '',
      lastRunAt: row.last_run_at,
      nextRunAt: next ? toIso(next) : null,
      lastStatus: row.last_status,
      unreadRuns: row.unread_runs,
      createdAt: row.created_at,
    };
  }

  taskRun(row: TaskRunRow): TaskRun {
    return {
      id: row.id,
      taskId: row.task_id,
      status: row.status,
      output: row.output,
      error: row.error,
      messageId: row.message_id,
      startedAt: row.started_at,
      finishedAt: row.finished_at,
    };
  }
}
