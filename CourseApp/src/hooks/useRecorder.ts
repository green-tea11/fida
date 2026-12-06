import { useCallback, useRef, useState } from 'react';
import { Platform } from 'react-native';
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import type { UploadFile } from '../api/client';

export type RecorderPhase = 'idle' | 'starting' | 'recording' | 'stopping';

export interface RecordingResult {
  file: UploadFile;
  durationMs: number;
}

/** Результат сразу содержит текст ошибки: состояние хука к этому моменту ещё не перерисовано. */
export type StartResult = { ok: true } | { ok: false; error: string | null };
export type StopResult = { ok: true; recording: RecordingResult } | { ok: false; error: string | null };

const OPTIONS = { ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true };

/** Громкость в дБ (−160…0) → 0…1 для полосок уровня. */
export const levelFromMetering = (metering: number | undefined): number => {
  if (metering === undefined || !Number.isFinite(metering)) return 0;
  const clamped = Math.max(-60, Math.min(0, metering));
  return (clamped + 60) / 60;
};

/** Запись голоса для диктовки и голосового режима. */
export function useRecorder() {
  const recorder = useAudioRecorder(OPTIONS);
  const state = useAudioRecorderState(recorder, 80);
  const [phase, setPhaseState] = useState<RecorderPhase>('idle');
  const [error, setError] = useState<string | null>(null);
  const phaseRef = useRef<RecorderPhase>('idle');
  const startedAt = useRef(0);

  const setPhase = useCallback((next: RecorderPhase) => {
    phaseRef.current = next;
    setPhaseState(next);
  }, []);

  const fail = useCallback((message: string) => {
    setError(message);
    return message;
  }, []);

  /** Микрофон уже открыт и запись подготовлена: нажатие начинает её мгновенно. */
  const prepared = useRef(false);

  /**
   * Подготовить микрофон заранее (голосовой режим делает это при открытии): разрешение, режим звука
   * и подготовка записи занимают до секунды — иначе начало фразы теряется.
   */
  const prepare = useCallback(async () => {
    if (phaseRef.current !== 'idle' || prepared.current) return;
    try {
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted || phaseRef.current !== 'idle') return;
      await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true });
      await recorder.prepareToRecordAsync();
      prepared.current = phaseRef.current === 'idle';
    } catch {
      prepared.current = false; // обычный путь в start() всё равно сработает
    }
  }, [recorder]);

  const start = useCallback(async (): Promise<StartResult> => {
    // Повторный запуск, пока запись уже идёт, ничего не ломает — просто игнорируется
    if (phaseRef.current !== 'idle') return { ok: false, error: null };
    setPhase('starting');
    setError(null);
    if (prepared.current) {
      prepared.current = false;
      try {
        recorder.record();
        startedAt.current = Date.now();
        setPhase('recording');
        return { ok: true };
      } catch {
        // подготовленная запись не завелась — идём полным путём ниже
      }
    }
    try {
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) {
        setPhase('idle');
        return { ok: false, error: fail('Нет доступа к микрофону. Разрешите его в настройках телефона.') };
      }
      await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      startedAt.current = Date.now();
      setPhase('recording');
      return { ok: true };
    } catch (err) {
      setPhase('idle');
      return { ok: false, error: fail(err instanceof Error ? err.message : 'Не удалось начать запись') };
    }
  }, [fail, recorder, setPhase]);

  const stop = useCallback(async (): Promise<StopResult> => {
    if (phaseRef.current !== 'recording') return { ok: false, error: null };
    setPhase('stopping');
    try {
      await recorder.stop();
      await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false });
      const uri = recorder.uri;
      if (!uri) return { ok: false, error: fail('Запись не сохранилась. Попробуйте ещё раз.') };
      const isWeb = Platform.OS === 'web';
      return {
        ok: true,
        recording: {
          durationMs: Date.now() - startedAt.current,
          file: {
            uri,
            name: isWeb ? 'voice.webm' : 'voice.m4a',
            mimeType: isWeb ? 'audio/webm' : 'audio/m4a',
          },
        },
      };
    } catch (err) {
      return { ok: false, error: fail(err instanceof Error ? err.message : 'Не удалось остановить запись') };
    } finally {
      setPhase('idle');
    }
  }, [fail, recorder, setPhase]);

  const cancel = useCallback(async () => {
    if (phaseRef.current !== 'recording') return;
    try {
      await recorder.stop();
    } catch {
      // запись могла уже остановиться
    }
    setPhase('idle');
  }, [recorder, setPhase]);

  return {
    phase,
    error,
    level: levelFromMetering(state.metering),
    durationMs: state.durationMillis,
    prepare,
    start,
    stop,
    cancel,
  };
}
