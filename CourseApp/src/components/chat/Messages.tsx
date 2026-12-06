import React, { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Copy, RotateCcw, Square, Volume2 } from 'lucide-react-native';
import type { Message } from '../../api/types';
import { useTheme } from '../../theme/ThemeProvider';
import { radius, space } from '../../theme/tokens';
import { tap } from '../../lib/haptics';
import { AppText, IconButton } from '../ui';
import { MessageAttachments } from './AttachmentViews';
import { MarkdownText } from './MarkdownText';
import { SourceList } from './SourceList';
import { ThinkingOrb } from '../orb/ThinkingOrb';

/** Шар «думаю» — чуть крупнее строки текста. */
const THINKING_ORB = 28;
import { ToolActivity } from './ToolActivity';

/** Сообщение пользователя — тональный пузырь справа. */
export const UserMessage = memo(function UserMessage({ message }: { message: Message }) {
  const { colors } = useTheme();
  return (
    <View style={styles.userWrap}>
      <MessageAttachments attachments={message.attachments} align="end" />
      {message.content ? (
        <View style={[styles.bubble, { backgroundColor: colors.sunken }]}>
          <AppText variant="body" selectable>
            {message.content}
          </AppText>
        </View>
      ) : null}
    </View>
  );
});

/** Три точки, пока модель думает и ещё не прислала ни слова. */
/** Ответа ещё нет: дышащий шар из точек (thinking-orbs) вместо трёх мигающих точек. */
export function Thinking() {
  return (
    <View style={styles.thinking} accessible accessibilityLabel="Ассистент думает" accessibilityLiveRegion="polite">
      <ThinkingOrb state="breathing" size={THINKING_ORB} tuning={20} />
    </View>
  );
}

interface AssistantMessageProps {
  message: Message;
  isLast: boolean;
  speaking: boolean;
  onSpeak: (message: Message) => void;
  onRegenerate?: () => void;
  onOpenChat?: (chatId: string) => void;
}

/**
 * Ответ ассистента — без пузыря, во всю ширину колонки, как в книге.
 * Сверху — что он делал, снизу — источники и действия.
 */
export const AssistantMessage = memo(function AssistantMessage({
  message,
  isLast,
  speaking,
  onSpeak,
  onRegenerate,
  onOpenChat,
}: AssistantMessageProps) {
  const streaming = message.status === 'streaming';
  const waiting = streaming && !message.content && !message.tools.some((t) => t.status === 'running');

  return (
    <View style={styles.assistant}>
      <ToolActivity tools={message.tools} />
      {waiting ? <Thinking /> : null}
      <MessageAttachments attachments={message.attachments} align="start" />
      {message.content ? <MarkdownText streaming={streaming}>{message.content}</MarkdownText> : null}
      {message.status === 'stopped' ? (
        <AppText variant="meta" tone="faint">
          Ответ остановлен
        </AppText>
      ) : null}
      {message.status === 'error' && !message.content ? (
        <AppText variant="meta" tone="negative">
          Не удалось получить ответ
        </AppText>
      ) : null}
      {!streaming ? (
        <>
          <SourceList sources={message.sources} onOpenChat={onOpenChat} />
          {message.content ? (
            <View style={styles.actions}>
              <IconButton
                icon={Copy}
                label="Копировать"
                size={34}
                iconSize={17}
                color="muted"
                onPress={() => {
                  tap();
                  void Clipboard.setStringAsync(message.content);
                }}
              />
              <IconButton
                icon={speaking ? Square : Volume2}
                label={speaking ? 'Остановить чтение' : 'Прочитать вслух'}
                size={34}
                iconSize={17}
                color={speaking ? 'accent' : 'muted'}
                onPress={() => onSpeak(message)}
              />
              {isLast && onRegenerate ? (
                <IconButton
                  icon={RotateCcw}
                  label="Ответить заново"
                  size={34}
                  iconSize={17}
                  color="muted"
                  onPress={onRegenerate}
                />
              ) : null}
            </View>
          ) : null}
        </>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  userWrap: { alignItems: 'flex-end', marginBottom: space.xl, paddingLeft: space.xxxl },
  bubble: {
    borderRadius: radius.bubble,
    paddingHorizontal: space.lg,
    paddingVertical: 10,
    maxWidth: '100%',
  },
  assistant: { marginBottom: space.xxl },
  actions: { flexDirection: 'row', gap: 2, marginLeft: -8, marginTop: -space.xs },
  thinking: { height: 32, justifyContent: 'center', alignItems: 'flex-start' },
});
