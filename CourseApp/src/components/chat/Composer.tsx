import React, { useEffect, useRef, useState } from 'react';
import { Platform, ScrollView, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import {
  ArrowUp,
  AudioLines,
  Camera,
  Check,
  FileText,
  Film,
  Globe,
  Image as ImageIcon,
  ImagePlus,
  Mic,
  Plus,
  Square,
  X,
} from 'lucide-react-native';
import { errorMessage } from '../../api/client';
import { api } from '../../api/endpoints';
import type { ServerFeatures } from '../../api/types';
import { useAttachments } from '../../hooks/useAttachments';
import { useRecorder } from '../../hooks/useRecorder';
import { useTheme } from '../../theme/ThemeProvider';
import { fonts, radius, space } from '../../theme/tokens';
import { formatDuration } from '../../lib/format';
import { tap } from '../../lib/haptics';
import { AppText, Chip, IconButton, ListRow, Sheet } from '../ui';
import { DraftAttachmentRow } from './DraftAttachmentRow';
import { ThinkingOrb } from '../orb/ThinkingOrb';

export interface ComposerProps {
  value: string;
  onChangeText: (text: string) => void;
  attachments: ReturnType<typeof useAttachments>;
  streaming: boolean;
  features: ServerFeatures;
  webSearch: boolean;
  onToggleWebSearch: () => void;
  imageMode: boolean;
  onToggleImage: () => void;
  placeholder: string;
  onSend: () => void;
  onStop: () => void;
  onVoiceMode: () => void;
}

const LEVEL_BARS = 28;
/** На экранах уже этого (в dp) «Поиск» и «Картинка» сжимаются до значков, иначе панель не помещается. */
const COMPACT_TOOLBAR_WIDTH = 400;

export function Composer({
  value,
  onChangeText,
  attachments,
  streaming,
  features,
  webSearch,
  onToggleWebSearch,
  imageMode,
  onToggleImage,
  placeholder,
  onSend,
  onStop,
  onVoiceMode,
}: ComposerProps) {
  const { colors } = useTheme();
  const [menuOpen, setMenuOpen] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [levels, setLevels] = useState<number[]>([]);
  const recorder = useRecorder();
  const inputRef = useRef<TextInput>(null);
  const compactToolbar = useWindowDimensions().width < COMPACT_TOOLBAR_WIDTH;

  const recording = recorder.phase !== 'idle';
  const hasContent = value.trim().length > 0 || attachments.items.length > 0;
  const sendable = value.trim().length > 0 || attachments.ready.length > 0;
  const canSend = sendable && !attachments.uploading && !attachments.failed && !streaming;

  useEffect(() => {
    if (recorder.phase !== 'recording') return;
    setLevels((prev) => [...prev.slice(-(LEVEL_BARS - 1)), recorder.level]);
  }, [recorder.level, recorder.phase]);

  const startDictation = async () => {
    setVoiceError(null);
    setLevels([]);
    tap();
    const started = await recorder.start();
    if (!started.ok && started.error) setVoiceError(started.error);
  };

  const finishDictation = async () => {
    const result = await recorder.stop();
    if (!result.ok) {
      if (result.error) setVoiceError(result.error);
      return;
    }
    setTranscribing(true);
    try {
      const { text } = await api.voice.transcribe(result.recording.file);
      const joined = value.trim() ? `${value.trim()} ${text.trim()}` : text.trim();
      onChangeText(joined);
      inputRef.current?.focus();
    } catch (error) {
      setVoiceError(errorMessage(error));
    } finally {
      setTranscribing(false);
    }
  };

  const handleKeyPress = (event: { nativeEvent: { key: string; shiftKey?: boolean }; preventDefault?: () => void }) => {
    if (Platform.OS !== 'web') return;
    if (event.nativeEvent.key === 'Enter' && !event.nativeEvent.shiftKey) {
      event.preventDefault?.();
      if (canSend) onSend();
    }
  };

  const notice =
    voiceError ??
    attachments.notice ??
    (attachments.failed ? 'Файл не загрузился — уберите его, чтобы отправить сообщение' : null);

  return (
    <View style={styles.dock}>
      {notice ? (
        <AppText variant="meta" tone="negative" style={styles.notice} accessibilityRole="alert">
          {notice}
        </AppText>
      ) : null}
      <View
        style={[
          styles.box,
          { backgroundColor: colors.raised, borderColor: colors.border, shadowColor: colors.shadow },
        ]}
      >
        {attachments.items.length ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.drafts}>
            {attachments.items.map((item) => (
              <DraftAttachmentRow key={item.localId} item={item} onRemove={() => attachments.remove(item.localId)} />
            ))}
          </ScrollView>
        ) : null}

        {recording || transcribing ? (
          <View style={styles.recording}>
            <IconButton icon={X} label="Отменить запись" onPress={() => void recorder.cancel()} disabled={transcribing} />
            <View style={styles.levels} accessibilityLabel="Идёт запись">
              {Array.from({ length: LEVEL_BARS }, (_, index) => {
                const level = levels[index - (LEVEL_BARS - levels.length)] ?? 0;
                return (
                  <View
                    key={index}
                    style={[styles.levelBar, { height: 4 + level * 24, backgroundColor: level ? colors.text : colors.control }]}
                  />
                );
              })}
            </View>
            <AppText variant="meta" tone="muted" style={styles.timer}>
              {formatDuration(recorder.durationMs)}
            </AppText>
            {transcribing ? (
              // речь распознаётся на сервере — шар «слушаю»
              <View style={styles.spinner} accessible accessibilityLabel="Распознаю речь">
                <ThinkingOrb state="listening" size={28} tuning={20} tone="accent" />
              </View>
            ) : (
              <IconButton icon={Check} label="Распознать речь" variant="filled" onPress={() => void finishDictation()} />
            )}
          </View>
        ) : (
          <TextInput
            ref={inputRef}
            value={value}
            onChangeText={onChangeText}
            placeholder={imageMode ? 'Опишите картинку, которую нарисовать' : placeholder}
            placeholderTextColor={colors.faint}
            multiline
            onKeyPress={handleKeyPress as never}
            selectionColor={colors.accent}
            accessibilityLabel="Сообщение"
            style={[
              styles.input,
              { color: colors.text },
              Platform.OS === 'web' && ({ outlineStyle: 'none' } as object),
            ]}
          />
        )}

        {!recording && !transcribing ? (
          <View style={styles.toolbar}>
            <IconButton icon={Plus} label="Прикрепить" variant="outline" size={36} iconSize={18} onPress={() => setMenuOpen(true)} />
            {features.webSearch ? (
              <Chip label="Поиск" icon={Globe} selected={webSearch} onPress={onToggleWebSearch} compact={compactToolbar} />
            ) : null}
            {features.imageGeneration ? (
              <Chip label="Картинка" icon={ImagePlus} selected={imageMode} onPress={onToggleImage} compact={compactToolbar} />
            ) : null}
            <View style={styles.spacer} />
            {streaming ? (
              <IconButton icon={Square} label="Остановить ответ" variant="filled" size={36} iconSize={14} onPress={onStop} />
            ) : hasContent ? (
              <IconButton
                icon={ArrowUp}
                label="Отправить"
                variant="filled"
                size={36}
                iconSize={18}
                disabled={!canSend}
                onPress={onSend}
              />
            ) : (
              <>
                {features.transcription ? (
                  <IconButton icon={Mic} label="Диктовка" size={36} iconSize={19} onPress={() => void startDictation()} />
                ) : null}
                {/* Без распознавания речи на сервере голосовой режим не заработает — кнопку не показываем */}
                {features.transcription ? (
                  <IconButton icon={AudioLines} label="Голосовой режим" variant="filled" size={36} iconSize={18} onPress={onVoiceMode} />
                ) : null}
              </>
            )}
          </View>
        ) : null}
      </View>

      <Sheet visible={menuOpen} onClose={() => setMenuOpen(false)} title="Прикрепить">
        <ListRow
          icon={Camera}
          title="Камера"
          subtitle="Снять фото или короткое видео"
          onPress={() => {
            setMenuOpen(false);
            void attachments.takePhoto();
          }}
        />
        <ListRow
          icon={ImageIcon}
          title="Фото"
          subtitle="Из галереи, можно несколько"
          onPress={() => {
            setMenuOpen(false);
            void attachments.pickImages();
          }}
        />
        {features.video ? (
          <ListRow
            icon={Film}
            title="Видео"
            subtitle="До минуты: модель посмотрит кадры и послушает звук"
            onPress={() => {
              setMenuOpen(false);
              void attachments.pickVideo();
            }}
          />
        ) : null}
        <ListRow
          icon={FileText}
          title="Файл"
          subtitle="PDF, DOCX, TXT, Markdown, CSV"
          onPress={() => {
            setMenuOpen(false);
            void attachments.pickFile();
          }}
        />
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  dock: { paddingHorizontal: space.md, paddingBottom: space.sm, width: '100%', maxWidth: 760, alignSelf: 'center' },
  notice: { paddingHorizontal: space.md, paddingBottom: space.sm },
  box: {
    borderRadius: radius.composer,
    borderWidth: 1,
    paddingTop: space.sm,
    paddingHorizontal: space.sm,
    paddingBottom: space.sm,
    shadowOpacity: 0.08,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  drafts: { gap: space.sm, paddingHorizontal: space.xs, paddingBottom: space.sm },
  input: {
    fontFamily: fonts.regular,
    fontSize: 16,
    lineHeight: 22,
    minHeight: 44,
    maxHeight: 168,
    paddingHorizontal: space.sm,
    paddingTop: space.sm,
    paddingBottom: space.sm,
    textAlignVertical: 'top',
  },
  toolbar: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingTop: space.xs },
  spacer: { flex: 1 },
  recording: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 52 },
  levels: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: 32 },
  levelBar: { width: 3, borderRadius: 2 },
  timer: { minWidth: 36, textAlign: 'right' },
  spinner: { width: 40, alignItems: 'center' },
});
