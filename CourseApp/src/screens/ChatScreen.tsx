import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Platform,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { ArrowDown, Ellipsis, Menu, SquarePen } from 'lucide-react-native';
import type { Message } from '../api/types';
import { revokePreviews, useAttachments } from '../hooks/useAttachments';
import { useChatSession } from '../hooks/useChatSession';
import { useSpeech } from '../hooks/useSpeech';
import { useAppData, useFeatures } from '../state/AppDataProvider';
import { useTheme } from '../theme/ThemeProvider';
import { layout, space } from '../theme/tokens';
import { APP_NAME } from '../config/app';
import type { ChatScreenProps } from '../navigation/types';
import { ChatActionsSheet } from '../navigation/ChatActionsSheet';
import { Header, IconButton, InlineError, Skeleton } from '../components/ui';
import { Composer } from '../components/chat/Composer';
import { Greeting, Suggestion } from '../components/chat/Greeting';
import { AssistantMessage, UserMessage } from '../components/chat/Messages';

export const WIDE_BREAKPOINT = 1024;
const NEAR_BOTTOM_PX = 120;

export function ChatScreen({ navigation, route }: ChatScreenProps) {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const wide = Platform.OS === 'web' && width >= WIDE_BREAKPOINT;
  const features = useFeatures();
  const { stats, projects, chats, upsertChat, patchChat, refreshChats, refreshStats } = useAppData();

  const params = route.params ?? {};
  const routeChatId = params.chatId ?? null;
  const projectId = params.projectId ?? null;
  const project = useMemo(() => projects.find((p) => p.id === projectId) ?? null, [projects, projectId]);

  const [draft, setDraft] = useState('');
  const [webSearch, setWebSearch] = useState(false);
  const [imageMode, setImageMode] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [atBottom, setAtBottomState] = useState(true);
  // Синхронная копия для обработчиков прокрутки и раскладки — state в них может быть устаревшим
  const atBottomRef = useRef(true);
  const dragging = useRef(false);
  const setAtBottom = useCallback((value: boolean) => {
    atBottomRef.current = value;
    setAtBottomState(value);
  }, []);
  const listRef = useRef<FlatList<Message>>(null);
  const attachments = useAttachments();
  const speech = useSpeech(features.speech);
  // Обработчики строк списка читают меняющиеся значения через ссылки, чтобы не пересоздаваться на каждый токен
  const speechRef = useRef(speech);
  speechRef.current = speech;

  const session = useChatSession({
    chatId: routeChatId,
    projectId,
    reloadKey: params.reloadKey,
    onChatCreated: (chat) => {
      upsertChat(chat);
      navigation.setParams({ chatId: chat.id, projectId: chat.projectId ?? undefined });
    },
    onTitle: (chatId, title) => patchChat(chatId, { title }),
    onActivity: () => {
      void refreshChats();
      void refreshStats();
    },
  });

  const sessionRef = useRef(session);
  sessionRef.current = session;
  const navigationRef = useRef(navigation);
  navigationRef.current = navigation;

  const chatInList = chats.find((c) => c.id === session.chatId) ?? session.chat;

  // В браузере картинку можно вставить из буфера (Ctrl+V): скриншот, копия изображения со страницы
  const { addCapturedImage } = attachments;
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return undefined;
    const onPaste = (event: ClipboardEvent) => {
      const images = Array.from(event.clipboardData?.files ?? []).filter((file) => file.type.startsWith('image/'));
      if (images.length === 0) return; // обычный текст вставляется как обычно
      event.preventDefault();
      for (const image of images) {
        void addCapturedImage({
          uri: URL.createObjectURL(image),
          name: image.name || 'pasted.png',
          mimeType: image.type,
          file: image,
        });
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [addCapturedImage]);

  // Другой чат открывается с последнего сообщения, даже если в прежнем мы листали вверх
  useEffect(() => {
    if (session.loading) setAtBottom(true);
  }, [session.loading, setAtBottom]);
  useEffect(() => setAtBottom(true), [session.chatId, setAtBottom]);

  // К последнему сообщению — по точным размерам: высота содержимого минус видимая высота.
  // Встроенный scrollToEnd считает конец по уже измеренным строкам, а на Android событие
  // «размер содержимого изменился» приходит раньше их замеров — и список не доезжал до конца.
  const listMetrics = useRef({ content: 0, visible: 0 });
  const scrollToLatest = useCallback((animated = false) => {
    const { content, visible } = listMetrics.current;
    listRef.current?.scrollToOffset({ offset: Math.max(0, content - visible), animated });
  }, []);

  // Список, построенный, пока экран был закрыт другим (голосовой режим), может пропустить
  // прокрутку — повторяем её, когда история загрузилась и когда экран снова на виду
  const settleAtEnd = useCallback(() => {
    if (!atBottomRef.current) return () => undefined;
    const timers = [80, 350].map((ms) => setTimeout(() => scrollToLatest(), ms));
    return () => timers.forEach(clearTimeout);
  }, [scrollToLatest]);
  useEffect(() => (session.loading ? undefined : settleAtEnd()), [session.loading, session.chatId, settleAtEnd]);
  useFocusEffect(settleAtEnd);

  const send = useCallback(
    async (text: string, options = { webSearch, image: imageMode }) => {
      const body = text.trim();
      if (!body && !attachments.ready.length) return;
      if (sessionRef.current.loading) return; // история ещё грузится: отправку затёрла бы загрузка
      if (attachments.failed) return; // поле ввода само подсказывает убрать незагрузившийся файл
      const previousItems = attachments.items;
      const ready = attachments.ready;
      setDraft('');
      attachments.clear();
      // режимы действуют на одно сообщение: «Поиск», оставшийся включённым, заставлял каждый ответ начинаться
      // с интернета — и защита от внедрения инструкций молча запрещала «запомни» и задачи
      setImageMode(false);
      setWebSearch(false);
      speech.stop();
      setAtBottom(true);
      const result = await session.send(body, ready, options);
      if (!result.accepted && !result.superseded && !result.busy) {
        // Пока шла неудачная отправка, пользователь мог начать новое сообщение — его не затираем
        setDraft((current) => (current.trim() ? current : body));
        attachments.restore(previousItems);
      } else if (result.accepted) {
        revokePreviews(previousItems);
      }
    },
    [attachments, imageMode, session, setAtBottom, speech, webSearch],
  );

  const onSuggestion = (suggestion: Suggestion) => {
    if (suggestion.options.webSearch) setWebSearch(true);
    void send(suggestion.text, { webSearch: Boolean(suggestion.options.webSearch) || webSearch, image: Boolean(suggestion.options.image) });
  };

  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    const near = contentSize.height - contentOffset.y - layoutMeasurement.height < NEAR_BOTTOM_PX;
    // «Ушли от конца» — только если листал сам человек. На телефоне список сжимается и растягивается
    // вместе с клавиатурой, и такие сдвиги не должны отключать слежение за ответом.
    // В браузере колесо мыши не даёт событий перетаскивания, поэтому там учитываем любую прокрутку.
    if (near) setAtBottom(true);
    else if (Platform.OS === 'web' || dragging.current) setAtBottom(false);
  };

  const newChat = () => {
    speech.stop();
    navigation.setParams({ chatId: undefined, projectId: project?.id });
  };

  const lastAssistantId = useMemo(() => {
    for (let i = session.messages.length - 1; i >= 0; i -= 1) {
      if (session.messages[i]?.role === 'assistant') return session.messages[i]?.id;
    }
    return undefined;
  }, [session.messages]);

  const onSpeak = useCallback((message: Message) => {
    const current = speechRef.current;
    if (current.speakingId === message.id) current.stop();
    else void current.speak(message.id, message.content);
  }, []);
  const onRegenerate = useCallback(() => void sessionRef.current.regenerate(), []);
  const onOpenChat = useCallback((chatId: string) => navigationRef.current.navigate('Chat', { chatId }), []);

  // Меняется только при смене озвучиваемого сообщения, последнего ответа или статуса стрима — не на каждый токен
  const speakingId = speech.speakingId;
  const canRegenerate = !session.streaming;
  const renderItem = useCallback(
    ({ item }: { item: Message }) =>
      item.role === 'user' ? (
        <UserMessage message={item} />
      ) : (
        <AssistantMessage
          message={item}
          isLast={item.id === lastAssistantId}
          speaking={speakingId === item.id}
          onSpeak={onSpeak}
          onRegenerate={canRegenerate ? onRegenerate : undefined}
          onOpenChat={onOpenChat}
        />
      ),
    [canRegenerate, lastAssistantId, onOpenChat, onRegenerate, onSpeak, speakingId],
  );

  const title = chatInList?.title || (project ? project.name : session.chatId ? 'Новый чат' : APP_NAME);
  const empty = !session.loading && !session.loadError && session.messages.length === 0;

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: colors.ground }]} edges={['top', 'left', 'right', 'bottom']}>
      <Header
        title={title}
        subtitle={project && session.chatId ? project.name : undefined}
        left={wide ? null : <IconButton icon={Menu} label="Открыть меню" onPress={() => navigation.openDrawer()} />}
        right={
          <>
            {session.chatId ? (
              <IconButton icon={Ellipsis} label="Действия с чатом" onPress={() => setActionsOpen(true)} />
            ) : null}
            <IconButton icon={SquarePen} label="Новый чат" onPress={newChat} />
          </>
        }
      />
      {/* SDK 54 включает edge-to-edge на Android: окно больше не сжимается под клавиатуру, отступ даём сами */}
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <View style={styles.flex}>
          {session.loading ? (
            <View style={styles.skeleton}>
              <Skeleton width="45%" height={38} rounded={19} style={styles.skeletonUser} />
              <Skeleton width="92%" />
              <Skeleton width="86%" />
              <Skeleton width="64%" />
            </View>
          ) : session.loadError ? (
            <View style={styles.skeleton}>
              <InlineError message={session.loadError} onRetry={() => void session.reload()} />
            </View>
          ) : empty ? (
            // Прокрутка, а не просто центрирование: с открытой клавиатурой приветствие не влезает
            // и иначе уезжает вверх под шапку
            <ScrollView
              style={styles.flex}
              contentContainerStyle={styles.greeting}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="interactive"
            >
              <Greeting
                attentive={draft.trim().length > 0}
                features={features}
                stats={stats}
                project={project}
                onSuggestion={onSuggestion}
              />
            </ScrollView>
          ) : (
            <FlatList
              ref={listRef}
              data={session.messages}
              keyExtractor={(item) => item.id}
              renderItem={renderItem}
              contentContainerStyle={styles.list}
              onScroll={onScroll}
              scrollEventThrottle={64}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="interactive"
              onScrollBeginDrag={() => {
                dragging.current = true;
              }}
              onScrollEndDrag={() => {
                dragging.current = false;
              }}
              onMomentumScrollEnd={() => {
                dragging.current = false;
              }}
              // клавиатура открылась или закрылась — остаёмся у последнего сообщения
              onLayout={(event) => {
                listMetrics.current.visible = event.nativeEvent.layout.height;
                if (atBottomRef.current) scrollToLatest();
              }}
              onContentSizeChange={(_width, height) => {
                listMetrics.current.content = height;
                if (atBottomRef.current) scrollToLatest();
              }}
              removeClippedSubviews={false}
            />
          )}
          {!atBottom && !empty && !session.loading && !session.loadError ? (
            <View style={styles.jump} pointerEvents="box-none">
              <IconButton
                icon={ArrowDown}
                label="К последнему сообщению"
                variant="outline"
                size={36}
                iconSize={18}
                onPress={() => {
                  setAtBottom(true);
                  scrollToLatest(true);
                }}
              />
            </View>
          ) : null}
        </View>

        {session.sendError ? (
          <View style={styles.sendError}>
            <InlineError
              message={session.sendError}
              onRetry={session.retry ? () => void session.retry?.() : undefined}
            />
          </View>
        ) : null}

        <Composer
          value={draft}
          onChangeText={(text) => {
            setDraft(text);
            if (session.sendError) session.dismissError();
          }}
          attachments={attachments}
          streaming={session.streaming}
          features={features}
          webSearch={webSearch}
          onToggleWebSearch={() => setWebSearch((v) => !v)}
          imageMode={imageMode}
          onToggleImage={() => setImageMode((v) => !v)}
          placeholder={project ? `Спросите о проекте «${project.name}»` : 'Спросите что угодно'}
          onSend={() => void send(draft)}
          onStop={session.stop}
          onVoiceMode={() => {
            speech.stop();
            navigation.navigate('Voice', { chatId: session.chatId ?? undefined, projectId: projectId ?? undefined });
          }}
        />
      </KeyboardAvoidingView>

      <ChatActionsSheet
        chat={actionsOpen ? chatInList ?? null : null}
        onClose={() => setActionsOpen(false)}
        onDeleted={() => navigation.setParams({ chatId: undefined })}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  list: {
    paddingHorizontal: space.xl,
    paddingTop: space.lg,
    paddingBottom: space.lg,
    width: '100%',
    maxWidth: layout.maxReadable,
    alignSelf: 'center',
  },
  greeting: { flexGrow: 1, justifyContent: 'center', paddingTop: space.lg, paddingBottom: space.xxxl },
  skeleton: {
    gap: space.md,
    paddingHorizontal: space.xl,
    paddingTop: space.xl,
    width: '100%',
    maxWidth: layout.maxReadable,
    alignSelf: 'center',
  },
  skeletonUser: { alignSelf: 'flex-end', marginBottom: space.lg },
  jump: { position: 'absolute', bottom: space.md, left: 0, right: 0, alignItems: 'center' },
  sendError: { paddingHorizontal: space.lg, paddingBottom: space.sm, width: '100%', maxWidth: 760, alignSelf: 'center' },
});
