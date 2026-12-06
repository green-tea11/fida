import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import * as Speech from 'expo-speech';
import { AudioPlayer, createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import { File, Paths } from 'expo-file-system';
import { api } from '../api/endpoints';

/** Убираем разметку, ссылки и код, чтобы синтез речи читал только текст. */
export function speakableText(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, ' Фрагмент кода пропущен. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_~>|]/g, '')
    .replace(/^\s*[-+]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const MAX_SPEECH_CHARS = 4000;
/** Страховка от зависания: озвучка не может идти дольше ~150 мс на символ (реальная речь — ~70 мс). */
const MAX_MS_PER_CHAR = 150;
const PLAYBACK_SLACK_MS = 8000;
const playbackLimit = (text: string) => text.length * MAX_MS_PER_CHAR + PLAYBACK_SLACK_MS;

/** Запускает ожидание конца воспроизведения; может вернуть функцию, снимающую подписки. */
type Playback = (done: () => void) => (() => void) | void;

/** finished — дочитали до конца; interrupted — остановили (кнопкой, новой озвучкой, уходом с экрана). */
export type SpeakEnd = 'finished' | 'interrupted';

/**
 * Озвучка ответов: сначала голос сервера (модель синтеза речи),
 * если он недоступен — встроенный синтез телефона на русском.
 */
export function useSpeech(serverSpeech: boolean) {
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const player = useRef<AudioPlayer | null>(null);
  const tempFile = useRef<File | null>(null);
  const webAudio = useRef<HTMLAudioElement | null>(null);
  const webUrl = useRef<string | null>(null);
  /** Завершает ожидание текущей озвучки — вызывается при остановке. */
  const interrupt = useRef<(() => void) | null>(null);
  const token = useRef(0);
  /** Эта копия хука запустила встроенный синтез: глобальный Speech.stop() не должен глушить чужую озвучку. */
  const deviceSpeech = useRef(false);

  const release = useCallback(() => {
    player.current?.remove();
    player.current = null;
    try {
      if (tempFile.current?.exists) tempFile.current.delete();
    } catch {
      // файл в кэше удалит система
    }
    tempFile.current = null;
    if (webAudio.current) {
      webAudio.current.pause();
      webAudio.current = null;
    }
    if (webUrl.current) {
      URL.revokeObjectURL(webUrl.current);
      webUrl.current = null;
    }
    if (deviceSpeech.current) {
      deviceSpeech.current = false;
      void Speech.stop();
    }
  }, []);

  const stop = useCallback(() => {
    token.current += 1;
    const resume = interrupt.current;
    interrupt.current = null;
    resume?.();
    release();
    setSpeakingId(null);
  }, [release]);

  useEffect(() => () => stop(), [stop]);

  /** Ждём конца воспроизведения, остановки или срабатывания страховочного таймера — что раньше. */
  const untilDone = useCallback(
    (playback: Playback, limitMs: number) =>
      new Promise<void>((resolve) => {
        let settled = false;
        let cleanup: (() => void) | void;
        const finish = () => {
          if (settled) return;
          settled = true;
          clearTimeout(watchdog);
          if (interrupt.current === finish) interrupt.current = null;
          try {
            cleanup?.();
          } catch {
            // плеер уже освобождён
          }
          resolve();
        };
        const watchdog = setTimeout(finish, limitMs);
        interrupt.current = finish;
        cleanup = playback(finish);
      }),
    [],
  );

  /** Готовит звук с сервера; null — пока его готовили, озвучку уже остановили. */
  const loadServerAudio = useCallback(async (text: string, ticket: number): Promise<Playback | null> => {
    const response = await api.voice.speak(text);
    if (token.current !== ticket) return null;
    if (Platform.OS === 'web') {
      const url = URL.createObjectURL(await response.blob());
      if (token.current !== ticket) {
        URL.revokeObjectURL(url);
        return null;
      }
      const audio = new Audio(url);
      webAudio.current = audio;
      webUrl.current = url;
      await audio.play();
      if (token.current !== ticket) return null; // остановили во время запуска — release() уже всё убрал
      return (done) => {
        audio.onended = done;
        audio.onerror = done;
        return () => {
          audio.onended = null;
          audio.onerror = null;
        };
      };
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (token.current !== ticket) return null;
    const file = new File(Paths.cache, `speech-${ticket}.mp3`);
    if (file.exists) file.delete();
    file.create();
    file.write(bytes);
    tempFile.current = file;
    await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false });
    // Остановили, пока переключался звук: файл уже удалён в release(), плеер не создаём
    if (token.current !== ticket) return null;
    const instance = createAudioPlayer({ uri: file.uri });
    player.current = instance;
    instance.play();
    return (done) => {
      const sub = instance.addListener('playbackStatusUpdate', (status) => {
        if (status.didJustFinish || /fail|error/i.test(status.playbackState)) done();
      });
      return () => sub.remove();
    };
  }, []);

  /** Промис завершается, когда озвучка закончилась или её прервали (нужно голосовому режиму). */
  const speak = useCallback(
    async (id: string, markdown: string): Promise<SpeakEnd> => {
      stop();
      const ticket = token.current;
      const text = speakableText(markdown).slice(0, MAX_SPEECH_CHARS);
      if (!text) return 'finished';
      const limit = playbackLimit(text);
      setSpeakingId(id);
      let played = false;
      if (serverSpeech) {
        try {
          const playback = await loadServerAudio(text, ticket);
          if (playback && token.current === ticket) {
            await untilDone(playback, limit);
            played = true;
          }
        } catch {
          // сервер не смог синтезировать речь — читаем голосом устройства
        }
      }
      if (!played && token.current === ticket) {
        await untilDone((done) => {
          deviceSpeech.current = true;
          Speech.speak(text, { language: 'ru-RU', rate: 1.0, onDone: done, onStopped: done, onError: done });
        }, limit);
      }
      if (token.current !== ticket) return 'interrupted';
      release();
      setSpeakingId(null);
      return 'finished';
    },
    [loadServerAudio, release, serverSpeech, stop, untilDone],
  );

  return { speakingId, speak, stop };
}
