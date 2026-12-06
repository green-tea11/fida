import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  ApiError,
  getServerUrl,
  getToken,
  initClient,
  setServerUrl,
  setToken,
  setUnauthorizedHandler,
} from '../api/client';
import { api } from '../api/endpoints';
import type { User } from '../api/types';

export type AuthStatus = 'loading' | 'signedOut' | 'signedIn' | 'unreachable';

interface AuthValue {
  status: AuthStatus;
  user: User | null;
  serverUrl: string;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (name: string, email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  /** Повторная проверка сессии — после смены адреса сервера или при недоступности. */
  retry: () => Promise<void>;
  changeServer: (url: string | null) => Promise<void>;
  setUser: (user: User) => void;
  deleteAccount: (password: string) => Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [user, setUserState] = useState<User | null>(null);
  const [serverUrl, setServerUrlState] = useState('');

  const resolveSession = useCallback(async () => {
    setServerUrlState(getServerUrl());
    try {
      const me = await api.me.get();
      setUserState(me.user);
      setStatus('signedIn');
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        await setToken(null);
        setUserState(null);
        setStatus('signedOut');
      } else {
        setStatus('unreachable');
      }
    }
  }, []);

  const bootstrap = useCallback(async () => {
    await initClient();
    setServerUrlState(getServerUrl());
    if (!getToken()) {
      setStatus('signedOut');
      return;
    }
    await resolveSession();
  }, [resolveSession]);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      void setToken(null);
      setUserState(null);
      setStatus('signedOut');
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    const result = await api.auth.login({ email: email.trim().toLowerCase(), password });
    await setToken(result.token);
    setUserState(result.user);
    setStatus('signedIn');
  }, []);

  const signUp = useCallback(async (name: string, email: string, password: string) => {
    const result = await api.auth.register({ name: name.trim(), email: email.trim().toLowerCase(), password });
    await setToken(result.token);
    setUserState(result.user);
    setStatus('signedIn');
  }, []);

  const signOut = useCallback(async () => {
    try {
      await api.auth.logout();
    } catch {
      // выходим локально даже без связи с сервером
    }
    await setToken(null);
    setUserState(null);
    setStatus('signedOut');
  }, []);

  const retry = useCallback(async () => {
    setStatus('loading');
    await bootstrap();
  }, [bootstrap]);

  const changeServer = useCallback(
    async (url: string | null) => {
      await setServerUrl(url);
      setServerUrlState(getServerUrl());
    },
    [],
  );

  const deleteAccount = useCallback(async (password: string) => {
    await api.me.remove(password);
    await setToken(null);
    setUserState(null);
    setStatus('signedOut');
  }, []);

  const value = useMemo<AuthValue>(
    () => ({
      status,
      user,
      serverUrl,
      signIn,
      signUp,
      signOut,
      retry,
      changeServer,
      setUser: setUserState,
      deleteAccount,
    }),
    [status, user, serverUrl, signIn, signUp, signOut, retry, changeServer, deleteAccount],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside AuthProvider');
  return value;
}
