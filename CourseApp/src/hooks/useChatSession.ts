import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from '../api/client';
import { api } from '../api/endpoints';
import type { Attachment, Chat, Message, SendOptions, StreamEvent } from '../api/types';
import {
  appendAssistant,
  confirmUser,
  dropMessage,
  finishStreaming,
  revealCount,
  streamOutcome,
  upsertMessage,
  upsertTool,
} from './chatMessages';

/**
 * Текст ответа приходит кусками разной длины. Показываем его не кусками, а плавно, по буквам:
 * очередь раскрывается примерно 30 раз в секунду со скоростью, которая догоняет поток (revealCount).
 */
const REVEAL_FRAME_MS = 33;

/** Не разрезаем пару UTF-16 (эмодзи, редкие символы) посередине. */
const safeCut = (text: string, count: number): number => {
  const code = text.charCodeAt(count - 1);
  return code >= 0xd800 && code <= 0xdbff && count < text.length ? count + 1 : count;
};

export interface ChatSessionOptions {
  chatId: string | null;
  projectId: string | null;
  /** Меняется, когда историю нужно перечитать (например, после голосового режима). */
  reloadKey?: number;
  onChatCreated: (chat: Chat) => void;
  onTitle: (chatId: string, title: string) => void;
  onActivity: (chatId: string) => void;
}

export interface SendResult {
  ok: boolean;
  /** Сообщение пользователя дошло до сервера: черновик можно не возвращать. */
  accepted: boolean;
  /** Пользователь успел перейти в другой чат — черновик в этот экран не возвращаем. */
  superseded: boolean;
  /** Предыдущая отправка ещё идёт (двойное нажатие) — этот текст уже отправляется, черновик не возвращаем. */
  busy: boolean;
  /** Итоговый ответ ассистента — нужен голосовому режиму, чтобы озвучить его. */
  reply: Message | null;
}

const REJECTED: SendResult = { ok: false, accepted: false, superseded: false, busy: false, reply: null };

interface StreamTracker {
  accepted: boolean;
  finished: boolean;
  error: string | null;
  replaceLast: boolean;
  reply: Message | null;
}

type StartStream = (id: string, signal: AbortSignal, onEvent: (event: StreamEvent) => void) => Promise<void>;

const localId = () => `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export function useChatSession({ chatId, projectId, reloadKey, onChatCreated, onTitle, onActivity }: ChatSessionOptions) {
  const [activeId, setActiveId] = useState<string | null>(chatId);
  const [chat, setChat] = useState<Chat | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(Boolean(chatId));
  const [loadError, setLoadError] = useState<string | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  /** Ошибку можно исправить повтором ответа: сообщение пользователя уже на сервере. */
  const [retryable, setRetryable] = useState(false);

  // null до первого эффекта: так первая отрисовка сама загрузит историю переданного чата
  const activeRef = useRef<string | null>(null);
  /** Растёт при каждой смене чата: отменяет результаты запросов, начатых в прежнем чате. */
  const epochRef = useRef(0);
  /** Номер текущей отправки (null — свободно). Занято с первой строки: защита от двойного нажатия. */
  const busyRef = useRef<number | null>(null);
  /** История чата ещё грузится: отправка сейчас была бы затёрта результатом загрузки. */
  const loadingRef = useRef(Boolean(chatId));
  const sendSeq = useRef(0);
  /** Растёт при «стоп»: отменяет и отправку, которая ещё только создаёт чат. */
  const stopRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  /** Пришло, но ещё не показано. */
  const pendingText = useRef('');
  /** Всё, что пришло в текущем ответе, — чтобы сверить с окончательным текстом из события done. */
  const receivedText = useRef('');
  const streamingId = useRef<string | null>(null);
  /** Какому сообщению дописываем буквы: после done поток закончен, а текст ещё дотекает. */
  const revealId = useRef<string | null>(null);
  const revealFrame = useRef<number | null>(null);
  const lastTick = useRef(0);
  const callbacks = useRef({ onChatCreated, onTitle, onActivity });
  callbacks.current = { onChatCreated, onTitle, onActivity };

  const appendTo = useCallback((target: string, chunk: string) => {
    setMessages((prev) => prev.map((m) => (m.id === target ? { ...m, content: m.content + chunk } : m)));
  }, []);

  const stopReveal = useCallback(() => {
    if (revealFrame.current !== null) cancelAnimationFrame(revealFrame.current);
    revealFrame.current = null;
  }, []);

  const tick = useCallback(
    (now: number) => {
      revealFrame.current = null;
      const elapsed = now - lastTick.current;
      if (elapsed >= REVEAL_FRAME_MS) {
        lastTick.current = now;
        const pending = pendingText.current;
        const target = revealId.current;
        const count = revealCount(pending.length, elapsed);
        if (count > 0 && target) {
          const cut = safeCut(pending, count);
          pendingText.current = pending.slice(cut);
          appendTo(target, pending.slice(0, cut));
        }
      }
      if (pendingText.current.length > 0) revealFrame.current = requestAnimationFrame(tick);
    },
    [appendTo],
  );

  const startReveal = useCallback(() => {
    if (revealFrame.current !== null) return;
    lastTick.current = globalThis.performance?.now?.() ?? Date.now();
    revealFrame.current = requestAnimationFrame(tick);
  }, [tick]);

  /** Показать всё, что ещё не показано, сразу: «стоп», ошибка, смена чата, новый ответ. */
  const flush = useCallback(() => {
    stopReveal();
    const chunk = pendingText.current;
    const target = revealId.current ?? streamingId.current;
    pendingText.current = '';
    if (chunk && target) appendTo(target, chunk);
  }, [appendTo, stopReveal]);

  const updateStreaming = useCallback((patch: (message: Message) => Message) => {
    const target = streamingId.current;
    if (!target) return;
    setMessages((prev) => prev.map((m) => (m.id === target ? patch(m) : m)));
  }, []);

  const load = useCallback(async (id: string) => {
    loadingRef.current = true;
    setLoading(true);
    setLoadError(null);
    try {
      const result = await api.chats.get(id);
      if (activeRef.current !== id) return;
      setChat(result.chat);
      setMessages(result.messages);
    } catch (error) {
      if (activeRef.current === id) setLoadError(errorMessage(error));
    } finally {
      if (activeRef.current === id) {
        loadingRef.current = false;
        setLoading(false);
      }
    }
  }, []);

  // Смена чата из бокового меню. Чат, созданный здесь же при первой отправке, не перечитываем.
  const lastReloadKey = useRef(reloadKey);
  useEffect(() => {
    const reloadRequested = reloadKey !== lastReloadKey.current;
    lastReloadKey.current = reloadKey;
    if (chatId === activeRef.current && !reloadRequested) return;
    epochRef.current += 1;
    abortRef.current?.abort();
    // Прежний поток доживает своё в фоне; общие ссылки отдаём новому чату сразу
    busyRef.current = null;
    streamingId.current = null;
    stopReveal();
    pendingText.current = '';
    receivedText.current = '';
    revealId.current = null;
    activeRef.current = chatId;
    setActiveId(chatId);
    setSendError(null);
    setRetryable(false);
    setStreaming(false);
    if (chatId) {
      void load(chatId);
    } else {
      setChat(null);
      setMessages([]);
      loadingRef.current = false;
      setLoading(false);
      setLoadError(null);
    }
  }, [chatId, reloadKey, load, stopReveal]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      stopReveal();
    },
    [stopReveal],
  );

  const handleEvent = useCallback(
    (event: StreamEvent, localUserId: string | null, tracker: StreamTracker) => {
      switch (event.type) {
        case 'user':
          tracker.accepted = true;
          setMessages((prev) => confirmUser(prev, localUserId, event.message));
          break;
        case 'start': {
          const replaceLast = tracker.replaceLast;
          tracker.replaceLast = false;
          flush(); // прежний ответ, если он ещё дотекал, показываем целиком — его хвост не попадёт в новый
          streamingId.current = event.messageId;
          revealId.current = event.messageId;
          receivedText.current = '';
          const draft = { id: event.messageId, chatId: activeRef.current ?? '', replaceLast, now: new Date().toISOString() };
          setMessages((prev) => appendAssistant(prev, draft));
          break;
        }
        case 'delta':
          pendingText.current += event.text;
          receivedText.current += event.text;
          startReveal();
          break;
        case 'tool':
          updateStreaming((m) => ({ ...m, tools: upsertTool(m.tools, event.tool) }));
          break;
        case 'sources':
          updateStreaming((m) => ({ ...m, sources: event.sources }));
          break;
        case 'attachment':
          updateStreaming((m) => ({ ...m, attachments: [...m.attachments, event.attachment] }));
          break;
        case 'title':
          setChat((prev) => (prev ? { ...prev, title: event.title } : prev));
          callbacks.current.onTitle(event.chatId, event.title);
          break;
        case 'done': {
          tracker.finished = true;
          tracker.reply = event.message;
          const final = event.message;
          const shown = receivedText.current.slice(0, receivedText.current.length - pendingText.current.length);
          if (revealId.current === final.id && final.content.startsWith(shown)) {
            // ответ готов, но буквы ещё дотекают: сохраняем готовое сообщение, хвост показываем плавно
            pendingText.current = final.content.slice(shown.length);
            setMessages((prev) => upsertMessage(prev, { ...final, content: shown }));
            if (pendingText.current) startReveal();
          } else {
            // сервер поправил текст (например, вырезал служебный вызов) — показываем окончательный сразу
            stopReveal();
            pendingText.current = '';
            setMessages((prev) => upsertMessage(prev, final));
          }
          streamingId.current = null;
          break;
        }
        case 'error':
          flush();
          tracker.finished = true;
          tracker.error = event.message;
          break;
      }
    },
    [flush, startReveal, stopReveal, updateStreaming],
  );

  /** Общий цикл стриминга для отправки и повтора ответа. */
  const runStream = useCallback(
    async (start: StartStream, id: string, localUserId: string | null, replaceLast: boolean): Promise<SendResult> => {
      const controller = new AbortController();
      abortRef.current = controller;
      const epoch = epochRef.current;
      const tracker: StreamTracker = { accepted: localUserId === null, finished: false, error: null, replaceLast, reply: null };
      setStreaming(true);
      setSendError(null);
      setRetryable(false);
      let thrown: string | null = null;
      try {
        await start(id, controller.signal, (event) => {
          if (!controller.signal.aborted) handleEvent(event, localUserId, tracker);
        });
      } catch (error) {
        thrown = errorMessage(error);
      }
      const aborted = controller.signal.aborted;
      const outcome = streamOutcome({ finished: tracker.finished, error: tracker.error, aborted, thrown });
      if (abortRef.current === controller) abortRef.current = null;
      const superseded = epochRef.current !== epoch;
      if (!superseded) {
        // обычный конец — текст дотекает сам; «стоп», ошибка или обрыв — показываем всё сразу
        if (outcome.status) flush();
        const target = streamingId.current;
        streamingId.current = null;
        if (outcome.status) setMessages((prev) => finishStreaming(prev, target, outcome.status ?? 'error'));
        // Сообщение не дошло до сервера (ошибка или «стоп» до ответа): убираем его, черновик вернётся в поле ввода
        if (!tracker.accepted && localUserId) setMessages((prev) => dropMessage(prev, localUserId));
        setSendError(outcome.error);
        setRetryable(Boolean(outcome.error) && tracker.accepted);
        setStreaming(false);
      }
      callbacks.current.onActivity(id);
      return { ok: outcome.error === null, accepted: tracker.accepted, superseded, busy: false, reply: tracker.reply };
    },
    [flush, handleEvent],
  );

  /** Чат создаётся при первой отправке. null — пока он создавался, пользователь ушёл в другой чат или нажал «стоп». */
  const ensureChat = useCallback(
    async (epoch: number, stops: number): Promise<string | null> => {
      if (activeRef.current) return activeRef.current;
      const created = await api.chats.create({ projectId });
      if (epochRef.current !== epoch || stopRef.current !== stops) {
        void api.chats.remove(created.id).catch(() => undefined); // пустой чат не нужен
        return null;
      }
      activeRef.current = created.id;
      setActiveId(created.id);
      setChat(created);
      callbacks.current.onChatCreated(created);
      return created.id;
    },
    [projectId],
  );

  const send = useCallback(
    async (text: string, attachments: Attachment[], options: SendOptions): Promise<SendResult> => {
      if (loadingRef.current) return REJECTED; // черновик вернётся в поле ввода
      if (busyRef.current !== null) return { ...REJECTED, busy: true };
      sendSeq.current += 1;
      const owner = sendSeq.current;
      busyRef.current = owner;
      const epoch = epochRef.current;
      const stops = stopRef.current;
      try {
        let id: string | null;
        try {
          id = await ensureChat(epoch, stops);
        } catch (error) {
          setSendError(errorMessage(error));
          setRetryable(false);
          return REJECTED;
        }
        if (!id) return { ...REJECTED, superseded: epochRef.current !== epoch };
        const optimistic: Message = {
          id: localId(),
          chatId: id,
          role: 'user',
          content: text,
          attachments,
          sources: [],
          tools: [],
          status: 'complete',
          createdAt: new Date().toISOString(),
        };
        setMessages((prev) => [...prev, optimistic]);
        return await runStream(
          (chatKey, signal, onEvent) =>
            api.chats.send(chatKey, { text, attachmentIds: attachments.map((a) => a.id), options }, signal, onEvent),
          id,
          optimistic.id,
          false,
        );
      } finally {
        if (busyRef.current === owner) busyRef.current = null;
      }
    },
    [ensureChat, runStream],
  );

  /** Новый ответ на последнее сообщение. Прежний ответ исчезает, только когда сервер начал новый. */
  const regenerate = useCallback(async () => {
    const id = activeRef.current;
    if (!id || loadingRef.current || busyRef.current !== null) return;
    sendSeq.current += 1;
    const owner = sendSeq.current;
    busyRef.current = owner;
    try {
      await runStream((chatKey, signal, onEvent) => api.chats.regenerate(chatKey, signal, onEvent), id, null, true);
    } finally {
      if (busyRef.current === owner) busyRef.current = null;
    }
  }, [runStream]);

  const stop = useCallback(() => {
    stopRef.current += 1;
    abortRef.current?.abort();
  }, []);

  const dismissError = useCallback(() => {
    setSendError(null);
    setRetryable(false);
  }, []);

  return {
    chatId: activeId,
    chat,
    messages,
    loading,
    loadError,
    streaming,
    sendError,
    /** Есть только для ошибок, которые исправляет повтор ответа. */
    retry: retryable && !streaming ? regenerate : undefined,
    dismissError,
    reload: () => (activeRef.current ? load(activeRef.current) : Promise.resolve()),
    send,
    regenerate,
    stop,
  };
}
