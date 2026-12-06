import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { errorMessage } from '../api/client';
import { api } from '../api/endpoints';
import type { Chat, Project, ServerConfig, Stats } from '../api/types';

/** Как часто обновлять список чатов и счётчики: задачи по расписанию пишут в свои чаты сами. */
const POLL_MS = 30_000;

interface AppDataValue {
  config: ServerConfig | null;
  stats: Stats | null;
  chats: Chat[];
  chatsLoaded: boolean;
  chatsError: string | null;
  projects: Project[];
  refreshChats: () => Promise<void>;
  refreshProjects: () => Promise<void>;
  refreshStats: () => Promise<void>;
  upsertChat: (chat: Chat) => void;
  patchChat: (id: string, patch: Partial<Chat>) => void;
  dropChat: (id: string) => void;
}

const AppDataContext = createContext<AppDataValue | null>(null);

export function AppDataProvider({ children }: { children: React.ReactNode }) {
  const [config, setConfig] = useState<ServerConfig | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [chats, setChats] = useState<Chat[]>([]);
  const [chatsLoaded, setChatsLoaded] = useState(false);
  const [chatsError, setChatsError] = useState<string | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const mounted = useRef(true);

  const refreshChats = useCallback(async () => {
    try {
      const list = await api.chats.list({ limit: 200 });
      if (!mounted.current) return;
      setChats(list);
      setChatsError(null);
    } catch (error) {
      if (mounted.current) setChatsError(errorMessage(error));
    } finally {
      if (mounted.current) setChatsLoaded(true);
    }
  }, []);

  const refreshProjects = useCallback(async () => {
    try {
      const list = await api.projects.list();
      if (mounted.current) setProjects(list);
    } catch {
      // список проектов не критичен для работы чата; ошибка видна на экране проектов
    }
  }, []);

  const refreshStats = useCallback(async () => {
    try {
      const me = await api.me.get();
      if (mounted.current) setStats(me.stats);
    } catch {
      // счётчики вторичны
    }
  }, []);

  // Без конфига прячутся микрофон, поиск и голос — поэтому при сбое пробуем снова на каждом опросе
  const configLoaded = useRef(false);
  const refreshConfig = useCallback(async () => {
    if (configLoaded.current) return;
    try {
      const value = await api.config();
      configLoaded.current = true;
      if (mounted.current) setConfig(value);
    } catch {
      // повторим на следующем опросе или при возвращении в приложение
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void refreshChats();
    void refreshProjects();
    void refreshStats();
    void refreshConfig();

    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (timer) return;
      timer = setInterval(() => {
        void refreshChats();
        void refreshStats();
        void refreshConfig();
      }, POLL_MS);
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    start();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void refreshChats();
        void refreshStats();
        void refreshConfig();
        start();
      } else {
        stop();
      }
    });
    return () => {
      mounted.current = false;
      stop();
      subscription.remove();
    };
  }, [refreshChats, refreshConfig, refreshProjects, refreshStats]);

  const upsertChat = useCallback((chat: Chat) => {
    setChats((prev) => [chat, ...prev.filter((item) => item.id !== chat.id)]);
  }, []);

  const patchChat = useCallback((id: string, patch: Partial<Chat>) => {
    setChats((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }, []);

  const dropChat = useCallback((id: string) => {
    setChats((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const value = useMemo<AppDataValue>(
    () => ({
      config,
      stats,
      chats,
      chatsLoaded,
      chatsError,
      projects,
      refreshChats,
      refreshProjects,
      refreshStats,
      upsertChat,
      patchChat,
      dropChat,
    }),
    [
      config,
      stats,
      chats,
      chatsLoaded,
      chatsError,
      projects,
      refreshChats,
      refreshProjects,
      refreshStats,
      upsertChat,
      patchChat,
      dropChat,
    ],
  );

  return <AppDataContext.Provider value={value}>{children}</AppDataContext.Provider>;
}

export function useAppData(): AppDataValue {
  const value = useContext(AppDataContext);
  if (!value) throw new Error('useAppData must be used inside AppDataProvider');
  return value;
}

/** Возможности сервера с безопасными значениями по умолчанию, пока конфиг не загружен. */
export function useFeatures() {
  const { config } = useAppData();
  return (
    config?.features ?? {
      webSearch: false,
      imageGeneration: false,
      vision: true,
      transcription: false,
      speech: false,
      video: false,
    }
  );
}
