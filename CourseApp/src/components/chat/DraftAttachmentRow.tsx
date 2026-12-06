import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { CircleExclamationPoint, FileText, Film, X } from 'lucide-react-native';
import type { DraftAttachment } from '../../hooks/useAttachments';
import { useTheme } from '../../theme/ThemeProvider';
import { radius, space } from '../../theme/tokens';
import { AppText, Icon } from '../ui';
import { ThinkingOrb } from '../orb/ThinkingOrb';

const SIZE = 64;

/** Вложение в поле ввода до отправки: миниатюра, статус загрузки, крестик. */
export function DraftAttachmentRow({ item, onRemove }: { item: DraftAttachment; onRemove: () => void }) {
  const { colors } = useTheme();
  const isMedia = item.kind === 'image' || item.kind === 'video';

  return (
    <View style={styles.wrap}>
      {isMedia ? (
        <View style={[styles.thumb, { backgroundColor: colors.sunken }]}>
          {item.previewUri ? (
            <Image source={{ uri: item.previewUri }} style={StyleSheet.absoluteFill} contentFit="cover" />
          ) : (
            <Icon icon={Film} size={22} color="muted" />
          )}
        </View>
      ) : (
        <View style={[styles.file, { backgroundColor: colors.sunken }]}>
          <Icon icon={FileText} size={18} color="muted" />
          <AppText variant="caption" numberOfLines={2} style={styles.fileName}>
            {item.name}
          </AppText>
        </View>
      )}

      {item.status !== 'ready' ? (
        <View style={[styles.overlay, { backgroundColor: item.status === 'error' ? colors.pillNegativeBg : colors.scrim }]}>
          {item.status === 'uploading' ? (
            // файл ещё грузится (видео — ещё и режется на кадры): орбиты из точек вместо спиннера
            <View accessible accessibilityLabel={item.kind === 'video' ? 'Обрабатываю видео' : 'Загружаю'}>
              <ThinkingOrb state="working" size={26} tuning={20} />
            </View>
          ) : (
            <Icon icon={CircleExclamationPoint} size={20} color={colors.pillNegativeInk} />
          )}
        </View>
      ) : null}

      <Pressable
        onPress={onRemove}
        hitSlop={10}
        accessibilityRole="button"
        accessibilityLabel={`Убрать ${item.name}`}
        style={[styles.remove, { backgroundColor: colors.primary, borderColor: colors.raised }]}
      >
        <Icon icon={X} size={12} color={colors.onPrimary} strokeWidth={2.5} />
      </Pressable>
      {item.status === 'error' && item.error ? (
        <AppText variant="caption" tone="negative" numberOfLines={1} style={styles.error}>
          {item.error}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingTop: 6, paddingRight: 6 },
  thumb: { width: SIZE, height: SIZE, borderRadius: radius.row, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  file: {
    width: 150,
    height: SIZE,
    borderRadius: radius.row,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.md,
  },
  fileName: { flex: 1 },
  overlay: {
    position: 'absolute',
    top: 6,
    left: 0,
    right: 6,
    bottom: 0,
    borderRadius: radius.row,
    alignItems: 'center',
    justifyContent: 'center',
  },
  remove: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  error: { maxWidth: 150, marginTop: 2 },
});
