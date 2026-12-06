import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CameraView, useCameraPermissions } from 'expo-camera';
import Animated, {
  cancelAnimation,
  Easing,
  FadeIn,
  FadeOut,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { Camera, CameraOff, Mic, Square, SwitchCamera, X } from 'lucide-react-native';
import { errorMessage } from '../api/client';
import { api } from '../api/endpoints';
import type { Attachment } from '../api/types';
import { useChatSession } from '../hooks/useChatSession';
import { useRecorder } from '../hooks/useRecorder';
import { useSpeech } from '../hooks/useSpeech';
import { useAppData, useFeatures } from '../state/AppDataProvider';
import { useTheme } from '../theme/ThemeProvider';
import { radius, space } from '../theme/tokens';
import type { RootScreenProps } from '../navigation/types';
import { AppText, IconButton } from '../components/ui';
import { ThinkingOrb } from '../components/orb/ThinkingOrb';
import { orbForVoice } from '../components/orb/orbStates';

type Phase = 'idle' | 'listening' | 'thinking' | 'speaking';

const PHASE_LABEL: Record<Phase, string> = {
  idle: 'Нажмите и говорите',
  listening: 'Слушаю. Нажмите, когда закончите',
  thinking: 'Думаю',
  speaking: 'Отвечаю. Нажмите, чтобы перебить',
};

/** Шар на весь экран разговора; с включённой камерой — компактный под видео. */
const ORB = 260;
const ORB_WITH_CAMERA = 96;

/**
 * Голосовой режим: разговор по очереди. Запись → распознавание → ответ агента → озвучка → снова запись.
 * С включённой камерой к каждой реплике прикладывается кадр — модель видит, что перед вами.
 */
export function VoiceScreen({ navigation, route }: RootScreenProps<'Voice'>) {
  const { colors } = useTheme();
  const features = useFeatures();
  const { upsertChat, patchChat, refreshChats } = useAppData();
  const [phase, setPhase] = useState<Phase>('idle');
  const [heard, setHeard] = useState('');
  const [reply, setReply] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [cameraOn, setCameraOn] = useState(false);
  const [facing, setFacing] = useState<'back' | 'front'>('back');
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView>(null);
  const active = useRef(true);

  const recorder = useRecorder();
  const speech = useSpeech(features.speech);
  const session = useChatSession({
    chatId: route.params.chatId ?? null,
    projectId: route.params.projectId ?? null,
    onChatCreated: (chat) => upsertChat(chat),
    onTitle: (chatId, title) => patchChat(chatId, { title }),
    onActivity: () => void refreshChats(),
  });

  const scale = useSharedValue(1);
  // Шар из точек анимируется сам; снаружи только дышит в такт голосу, пока ассистент слушает
  useEffect(() => {
    cancelAnimation(scale);
    if (phase !== 'listening') scale.value = withTiming(1, { duration: 360, easing: Easing.out(Easing.cubic) });
  }, [phase, scale]);
  useEffect(() => {
    if (phase === 'listening') scale.value = withSpring(1 + recorder.level * 0.35, { damping: 14, stiffness: 180 });
  }, [phase, recorder.level, scale]);
  const orbStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  const orb = orbForVoice(phase);

  // Микрофон готовим заранее, пока экран ждёт: нажатие начинает запись сразу, без потери начала фразы.
  // Не во время озвучки: на iPhone открытый микрофон переводит звук в тихий динамик у уха.
  const { prepare: prepareMic } = recorder;
  useEffect(() => {
    if (phase === 'idle') void prepareMic();
  }, [phase, prepareMic]);
  const orbSize = cameraOn ? ORB_WITH_CAMERA : ORB;

  /** Номер текущей реплики: «стоп» и выход его меняют, и запоздавшие ответы старой реплики выбрасываются. */
  const turn = useRef(0);
  const leaving = useRef(false);
  const isCurrent = (ticket: number) => active.current && turn.current === ticket;

  const listen = useCallback(async () => {
    setError(null);
    const started = await recorder.start();
    if (!active.current) {
      void recorder.cancel();
      return;
    }
    if (started.ok) {
      setPhase('listening');
      return;
    }
    if (started.error) setError(started.error);
    // Запись не началась (после озвучки фаза всё ещё «speaking»): возвращаемся в ожидание,
    // но не трогаем уже идущую запись — повторный запуск отклоняется без текста ошибки
    setPhase((current) => (current === 'listening' ? current : 'idle'));
  }, [recorder]);

  const captureFrame = useCallback(async (): Promise<Attachment | null> => {
    if (!cameraOn || !cameraRef.current) return null;
    try {
      const photo = await cameraRef.current.takePictureAsync({ quality: 0.6, skipProcessing: true });
      if (!photo?.uri) return null;
      return await api.files.upload({ uri: photo.uri, name: 'camera.jpg', mimeType: 'image/jpeg' });
    } catch {
      return null; // без кадра разговор всё равно продолжается
    }
  }, [cameraOn]);

  const finishTurn = useCallback(async () => {
    turn.current += 1;
    const ticket = turn.current;
    const stopped = await recorder.stop();
    if (!isCurrent(ticket)) return;
    if (!stopped.ok) {
      if (stopped.error) setError(stopped.error);
      setPhase('idle');
      return;
    }
    setPhase('thinking');
    try {
      const [{ text }, frame] = await Promise.all([api.voice.transcribe(stopped.recording.file), captureFrame()]);
      if (!isCurrent(ticket)) return;
      if (!text.trim()) {
        setError('Не расслышал. Попробуйте ещё раз.');
        setPhase('idle');
        return;
      }
      setHeard(text);
      setReply('');
      const result = await session.send(text, frame ? [frame] : [], { voice: true });
      if (!isCurrent(ticket)) return;
      if (!result.ok || !result.reply) {
        setPhase('idle');
        return;
      }
      setReply(result.reply.content);
      setPhase('speaking');
      const end = await speech.speak(result.reply.id, result.reply.content);
      // Перебили касанием — новая запись уже запущена там же, второй раз не начинаем
      if (end === 'finished' && isCurrent(ticket)) void listen();
    } catch (err) {
      if (!isCurrent(ticket)) return;
      setError(errorMessage(err));
      setPhase('idle');
    }
  }, [captureFrame, listen, recorder, session, speech]);

  const onMain = () => {
    if (phase === 'idle') void listen();
    else if (phase === 'listening') void finishTurn();
    else if (phase === 'speaking') {
      speech.stop();
      void listen();
    } else if (phase === 'thinking') {
      turn.current += 1;
      session.stop();
      setPhase('idle');
    }
  };

  const { chatId, stop: stopReply } = session;
  const { stop: stopSpeech } = speech;
  const { cancel: cancelRecording } = recorder;
  const close = useCallback(() => {
    leaving.current = true;
    active.current = false;
    turn.current += 1;
    stopSpeech();
    void cancelRecording();
    stopReply();
    // Экран чата перечитает историю: в ней появились реплики голосового режима
    navigation.popTo('Main', {
      screen: 'Chat',
      params: { chatId: chatId ?? undefined, projectId: route.params.projectId, reloadKey: Date.now() },
    });
  }, [cancelRecording, chatId, navigation, route.params.projectId, stopReply, stopSpeech]);

  // Жест «назад» и кнопка «Назад» на Android уходят тем же путём, что и крестик
  useEffect(
    () =>
      navigation.addListener('beforeRemove', (event) => {
        if (leaving.current) return;
        event.preventDefault();
        close();
      }),
    [close, navigation],
  );

  useEffect(
    () => () => {
      // Экран закрыли не через крестик (например, сброс навигации): реплика больше не продолжается
      active.current = false;
      turn.current += 1;
    },
    [],
  );

  const toggleCamera = async () => {
    if (cameraOn) {
      setCameraOn(false);
      return;
    }
    const granted = permission?.granted || (await requestPermission()).granted;
    if (granted) setCameraOn(true);
    else setError('Нет доступа к камере');
  };

  const statusText = error ?? session.sendError ?? PHASE_LABEL[phase];
  // Пока ответ пишется, он виден сразу — не нужно молча ждать, пока модель допишет до конца
  const streamingReply = session.messages.find((m) => m.role === 'assistant' && m.status === 'streaming')?.content ?? '';
  const shownReply = phase === 'thinking' && streamingReply ? streamingReply : reply;

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: colors.ground }]}>
      <View style={styles.top}>
        <AppText variant="label" tone="muted">
          Голосовой режим
        </AppText>
      </View>

      <View style={styles.stage}>
        {cameraOn ? (
          <View style={[styles.camera, { backgroundColor: colors.sunken }]}>
            <CameraView ref={cameraRef} style={StyleSheet.absoluteFill} facing={facing} />
            <View style={styles.cameraFlip}>
              <IconButton
                icon={SwitchCamera}
                label="Сменить камеру"
                variant="tonal"
                onPress={() => setFacing((f) => (f === 'back' ? 'front' : 'back'))}
              />
            </View>
          </View>
        ) : null}

        {/* Шар из точек (thinking-orbs): у каждой фазы разговора свой рисунок, смена — плавным перетеканием */}
        <Pressable
          onPress={onMain}
          accessibilityRole="button"
          accessibilityLabel={statusText}
          style={{ width: orbSize, height: orbSize }}
        >
          <Animated.View style={[StyleSheet.absoluteFill, orbStyle]}>
            <Animated.View
              key={`${orb.state}-${orb.tone}-${orbSize}`}
              entering={FadeIn.duration(520)}
              exiting={FadeOut.duration(420)}
              style={StyleSheet.absoluteFill}
            >
              <ThinkingOrb state={orb.state} tone={orb.tone} size={orbSize} />
            </Animated.View>
          </Animated.View>
        </Pressable>

        <AppText variant="label" tone={error ? 'negative' : 'muted'} center style={styles.status} accessibilityLiveRegion="polite">
          {statusText}
        </AppText>
        {heard ? (
          <AppText variant="small" tone="muted" center numberOfLines={2} style={styles.transcript}>
            «{heard}»
          </AppText>
        ) : null}
        {shownReply ? (
          <AppText variant="body" center numberOfLines={5} style={styles.transcript}>
            {shownReply.replace(/[#*_`>]/g, '')}
          </AppText>
        ) : null}
      </View>

      <View style={styles.controls}>
        <IconButton
          icon={cameraOn ? CameraOff : Camera}
          label={cameraOn ? 'Выключить камеру' : 'Показать камеру'}
          variant="tonal"
          size={56}
          iconSize={22}
          onPress={() => void toggleCamera()}
        />
        <IconButton
          icon={phase === 'listening' ? Square : Mic}
          label={phase === 'listening' ? 'Закончить реплику' : 'Говорить'}
          variant="filled"
          size={72}
          iconSize={phase === 'listening' ? 22 : 28}
          onPress={onMain}
        />
        <IconButton icon={X} label="Завершить" variant="tonal" size={56} iconSize={22} onPress={close} />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  top: { alignItems: 'center', justifyContent: 'center', height: 52 },
  stage: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.xl, gap: space.lg },
  camera: { width: '100%', maxWidth: 420, aspectRatio: 3 / 4, borderRadius: radius.card, overflow: 'hidden' },
  cameraFlip: { position: 'absolute', right: space.md, top: space.md },
  status: { marginTop: space.md },
  transcript: { maxWidth: 480 },
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-evenly',
    paddingBottom: space.xxl,
    paddingTop: space.md,
  },
});
