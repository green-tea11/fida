import React, { useState } from 'react';
import { Modal, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Image } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FileText, Film, X } from 'lucide-react-native';
import type { Attachment } from '../../api/types';
import { api } from '../../api/endpoints';
import { useTheme } from '../../theme/ThemeProvider';
import { radius, space } from '../../theme/tokens';
import { formatDuration, formatSize } from '../../lib/format';
import { AppText, Icon, IconButton } from '../ui';

/** Полноэкранный просмотр картинки. */
export function ImageViewer({ attachment, onClose }: { attachment: Attachment | null; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={attachment !== null} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.viewer}>
        {attachment ? (
          <Image
            source={{ uri: api.fileUrl(attachment.url) }}
            style={StyleSheet.absoluteFill}
            contentFit="contain"
            accessibilityLabel={attachment.name}
          />
        ) : null}
        <View style={[styles.viewerClose, { top: insets.top + space.sm }]}>
          <IconButton icon={X} label="Закрыть" onPress={onClose} variant="tonal" />
        </View>
      </View>
    </Modal>
  );
}

function FileChip({ attachment }: { attachment: Attachment }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.file, { borderColor: colors.border, backgroundColor: colors.ground }]}>
      <Icon icon={FileText} size={18} color="muted" />
      <View style={styles.fileBody}>
        <AppText variant="small" numberOfLines={1}>
          {attachment.name}
        </AppText>
        <AppText variant="caption" tone="muted">
          {formatSize(attachment.size)}
        </AppText>
      </View>
    </View>
  );
}

function VideoTile({ attachment, size }: { attachment: Attachment; size: number }) {
  const { colors } = useTheme();
  const poster = attachment.frames?.[0];
  return (
    <View style={[styles.tile, { width: size, height: size, backgroundColor: colors.sunken }]}>
      {poster ? (
        <Image source={{ uri: api.fileUrl(poster.url) }} style={StyleSheet.absoluteFill} contentFit="cover" />
      ) : null}
      <View style={[styles.videoBadge, { backgroundColor: colors.scrim }]}>
        <Icon icon={Film} size={13} color="#ffffff" />
        <AppText variant="caption" style={styles.videoText}>
          {attachment.durationMs ? formatDuration(attachment.durationMs) : 'Видео'}
        </AppText>
      </View>
    </View>
  );
}

/**
 * Вложения в сообщении. Картинки — плиткой; сгенерированная картинка — крупно, во всю ширину.
 */
export function MessageAttachments({ attachments, align }: { attachments: Attachment[]; align: 'start' | 'end' }) {
  const { width } = useWindowDimensions();
  const [viewing, setViewing] = useState<Attachment | null>(null);
  if (!attachments.length) return null;

  const images = attachments.filter((a) => a.kind === 'image');
  const videos = attachments.filter((a) => a.kind === 'video');
  const files = attachments.filter((a) => a.kind === 'document' || a.kind === 'audio');
  const columnWidth = Math.min(width - space.xl * 2, 560);
  const tile = images.length === 1 && videos.length === 0 ? Math.min(columnWidth * 0.72, 320) : 104;

  return (
    <View style={[styles.wrap, { alignItems: align === 'end' ? 'flex-end' : 'flex-start' }]}>
      {images.length || videos.length ? (
        <View style={[styles.grid, { justifyContent: align === 'end' ? 'flex-end' : 'flex-start' }]}>
          {images.map((image) => {
            const generated = Boolean(image.generated);
            const ratio = image.width && image.height ? image.width / image.height : 1;
            const w = generated ? columnWidth : tile;
            const h = generated ? columnWidth / ratio : tile;
            return (
              <Pressable
                key={image.id}
                onPress={() => setViewing(image)}
                accessibilityRole="imagebutton"
                accessibilityLabel={generated ? 'Сгенерированное изображение' : image.name}
              >
                <Image
                  source={{ uri: api.fileUrl(image.url) }}
                  style={[styles.tile, { width: w, height: h }]}
                  contentFit="cover"
                  transition={160}
                />
              </Pressable>
            );
          })}
          {videos.map((video) => (
            <VideoTile key={video.id} attachment={video} size={tile} />
          ))}
        </View>
      ) : null}
      {files.map((file) => (
        <FileChip key={file.id} attachment={file} />
      ))}
      <ImageViewer attachment={viewing} onClose={() => setViewing(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space.sm, marginBottom: space.sm },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  tile: { borderRadius: radius.media, overflow: 'hidden' },
  file: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    maxWidth: 280,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.row,
    borderWidth: 1,
  },
  fileBody: { flexShrink: 1 },
  videoBadge: {
    position: 'absolute',
    left: 6,
    bottom: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.pill,
  },
  videoText: { color: '#ffffff' },
  viewer: { flex: 1, backgroundColor: '#000000' },
  viewerClose: { position: 'absolute', right: space.lg },
});
