import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { TurnEvent, TurnResult } from '../agent/turn';
import type { ChatRow } from '../db/repositories/chats';
import { AppError, notFound, unavailable, validation } from '../errors';
import { done, idParams, ok, parse, perUserLimit } from '../http/common';
import { openSse, type SseChannel } from '../http/sse';
import type { Services } from '../services';
import type { MessageOptions } from '../types';

const MESSAGE_RATE_LIMIT = perUserLimit(30);

const listQuery = z.object({
  projectId: z.string().max(64).optional(),
  q: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});
const createBody = z.object({
  projectId: z.string().max(64).nullable().optional(),
  title: z.string().trim().max(120).optional(),
});
const patchBody = z.object({
  title: z.string().trim().min(1, 'Название не может быть пустым').max(120).optional(),
  pinned: z.boolean().optional(),
  projectId: z.string().max(64).nullable().optional(),
});
const messageBody = z
  .object({
    text: z.string().max(32_000, 'Сообщение слишком длинное').default(''),
    attachmentIds: z.array(z.string().max(64)).max(10, 'Не больше 10 вложений').default([]),
    options: z
      .object({ webSearch: z.boolean().optional(), image: z.boolean().optional(), voice: z.boolean().optional() })
      .default({}),
  })
  .refine((body) => body.text.trim().length > 0 || body.attachmentIds.length > 0, 'Сообщение пустое');

function sendTurnEvent(sse: SseChannel, event: TurnEvent): void {
  switch (event.type) {
    case 'start':
      return sse.send('start', { messageId: event.messageId });
    case 'delta':
      return sse.send('delta', { text: event.text });
    case 'tool':
      return sse.send('tool', event.tool);
    case 'sources':
      return sse.send('sources', { sources: event.sources });
    case 'attachment':
      return sse.send('attachment', { attachment: event.attachment });
    case 'title':
      return sse.send('title', { chatId: event.chatId, title: event.title });
  }
}

export function chatRoutes(app: FastifyInstance, services: Services): void {
  const { repos, serializer } = services;
  const { chatLocks } = services;

  const ownedChat = (userId: string, id: string): ChatRow => {
    const chat = repos.chats.get(userId, id);
    if (!chat) throw notFound('Чат');
    return chat;
  };

  const assertProject = (userId: string, projectId: string | null | undefined): void => {
    if (projectId && !repos.projects.get(userId, projectId)) throw notFound('Проект');
  };

  const beginTurn = (chat: ChatRow): void => {
    if (!services.ai.chat) throw unavailable('Языковая модель не настроена: укажите OPENAI_API_KEY или запустите Ollama');
    if (!chatLocks.tryAcquire(chat.id)) throw new AppError('conflict', 'В этом чате уже генерируется ответ');
  };

  /** Streams one assistant reply into an already opened SSE channel. */
  const streamReply = async (sse: SseChannel, userId: string, chat: ChatRow, options: MessageOptions): Promise<void> => {
    let finished = false;
    // ответ уходит клиенту сразу после сохранения: название чата дописывается следом
    const finish = (result: TurnResult): void => {
      if (finished) return;
      finished = true;
      if (result.outcome === 'error') sse.send('error', { message: result.error ?? 'Модель не ответила' });
      else sse.send('done', { message: serializer.message(result.message) });
    };
    try {
      const result = await services.turns.run({
        userId,
        chat,
        options,
        timezone: services.config.defaultTimezone,
        taskMode: false,
        allowWeb: true,
        signal: AbortSignal.any([sse.signal, services.shutdown.signal]),
        emit: (event) => sendTurnEvent(sse, event),
        onSaved: finish,
      });
      finish(result);
    } catch (error) {
      services.logger.error({ err: error, chatId: chat.id }, 'Ошибка при генерации ответа');
      if (!finished) sse.send('error', { message: error instanceof AppError ? error.message : 'Внутренняя ошибка сервера' });
    } finally {
      chatLocks.release(chat.id);
      sse.close();
    }
  };

  app.get('/api/chats', async (request) => {
    const query = parse(listQuery, request.query);
    return ok(repos.chats.list(request.userId, query).map((row) => serializer.chat(row)));
  });

  app.post('/api/chats', async (request, reply) => {
    const body = parse(createBody, request.body);
    assertProject(request.userId, body.projectId);
    const chat = repos.chats.create({ userId: request.userId, projectId: body.projectId ?? null, ...(body.title ? { title: body.title } : {}) });
    return reply.status(201).send(ok(serializer.chat(chat)));
  });

  app.get('/api/chats/:id', async (request) => {
    const { id } = parse(idParams, request.params);
    const chat = ownedChat(request.userId, id);
    if (chat.unread === 1) repos.chats.setUnread(chat.id, false);
    if (chat.kind === 'task') {
      for (const task of repos.tasks.list(request.userId)) if (task.chat_id === chat.id) repos.tasks.markRead(task.id);
    }
    const messages = repos.messages.listByChat(chat.id).map((message) => serializer.message(message));
    return ok({ chat: serializer.chat({ ...chat, unread: 0 }), messages });
  });

  app.patch('/api/chats/:id', async (request) => {
    const { id } = parse(idParams, request.params);
    const body = parse(patchBody, request.body);
    assertProject(request.userId, body.projectId);
    const chat = repos.chats.update(request.userId, id, body);
    if (!chat) throw notFound('Чат');
    return ok(serializer.chat(chat));
  });

  app.delete('/api/chats/:id', async (request) => {
    const { id } = parse(idParams, request.params);
    if (!repos.chats.delete(request.userId, id)) throw notFound('Чат');
    return done();
  });

  app.post('/api/chats/:id/messages', { config: MESSAGE_RATE_LIMIT }, async (request, reply) => {
    const { id } = parse(idParams, request.params);
    const body = parse(messageBody, request.body);
    const chat = ownedChat(request.userId, id);
    const files = repos.files.getMany(request.userId, body.attachmentIds);
    if (files.length !== body.attachmentIds.length) throw notFound('Вложение');
    beginTurn(chat);
    let sse: SseChannel;
    try {
      const message = repos.messages.insert({
        chatId: chat.id,
        userId: request.userId,
        role: 'user',
        content: body.text.trim(),
        attachmentIds: body.attachmentIds,
      });
      repos.chats.touch(chat.id);
      sse = openSse(reply);
      sse.send('user', { message: serializer.message(message) });
    } catch (error) {
      chatLocks.release(chat.id);
      throw error;
    }
    await streamReply(sse, request.userId, chat, body.options);
  });

  app.post('/api/chats/:id/regenerate', { config: MESSAGE_RATE_LIMIT }, async (request, reply) => {
    const { id } = parse(idParams, request.params);
    const chat = ownedChat(request.userId, id);
    const history = repos.messages.listByChat(chat.id);
    const lastUser = history.map((message) => message.role).lastIndexOf('user');
    if (lastUser < 0) throw validation('В чате нет сообщений для повторного ответа');
    // сначала проверяем, что ответ вообще можно получить: иначе старый ответ пропал бы зря
    beginTurn(chat);
    let sse: SseChannel;
    try {
      repos.messages.deleteMany(history.slice(lastUser + 1).map((message) => message.id));
      sse = openSse(reply);
    } catch (error) {
      chatLocks.release(chat.id);
      throw error;
    }
    await streamReply(sse, request.userId, chat, {});
  });
}
