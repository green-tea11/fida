import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { BookOpen, ExternalLink, Globe, MessageSquare } from 'lucide-react-native';
import type { Source } from '../../api/types';
import { useTheme } from '../../theme/ThemeProvider';
import { radius, space } from '../../theme/tokens';
import { openExternal } from '../../lib/links';
import { AppText, Button, Icon, Sheet } from '../ui';

const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
};

const sourceLabel = (source: Source): string => (source.type === 'web' ? hostOf(source.url) : source.title);

/** Источники ответа: сайты, документы базы знаний, прошлые чаты. Нажатие — подробности. */
export function SourceList({ sources, onOpenChat }: { sources: Source[]; onOpenChat?: (chatId: string) => void }) {
  const { colors } = useTheme();
  const [open, setOpen] = useState<Source | null>(null);
  if (!sources.length) return null;

  return (
    <>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}
        style={styles.scroller}
      >
        {sources.map((source, index) => (
          <Pressable
            key={`${source.type}-${index}`}
            onPress={() => setOpen(source)}
            accessibilityRole="button"
            accessibilityLabel={`Источник ${index + 1}: ${source.title}`}
            style={({ pressed }) => [
              styles.chip,
              { borderColor: colors.border, backgroundColor: pressed ? colors.sunken : colors.ground },
            ]}
          >
            <AppText variant="caption" tone="accent">
              {index + 1}
            </AppText>
            <Icon
              icon={source.type === 'web' ? Globe : source.type === 'document' ? BookOpen : MessageSquare}
              size={13}
              color="muted"
            />
            <AppText variant="caption" tone="muted" numberOfLines={1} style={styles.chipText}>
              {sourceLabel(source)}
            </AppText>
          </Pressable>
        ))}
      </ScrollView>

      <Sheet visible={open !== null} onClose={() => setOpen(null)} title={open?.title}>
        {open ? (
          <View style={styles.detail}>
            <AppText variant="meta" tone="muted">
              {open.type === 'web'
                ? hostOf(open.url)
                : open.type === 'document'
                  ? `Документ из базы знаний · фрагмент ${open.chunkIndex + 1}`
                  : 'Из прошлого разговора'}
            </AppText>
            {open.snippet ? (
              <AppText variant="small" style={[styles.snippet, { backgroundColor: colors.sunken }]}>
                {open.snippet}
              </AppText>
            ) : null}
            {open.type === 'web' ? (
              <Button
                label="Открыть страницу"
                icon={ExternalLink}
                variant="secondary"
                onPress={() => {
                  void openExternal(open.url);
                  setOpen(null);
                }}
              />
            ) : null}
            {open.type === 'chat' && onOpenChat ? (
              <Button
                label="Перейти в чат"
                variant="secondary"
                onPress={() => {
                  onOpenChat(open.chatId);
                  setOpen(null);
                }}
              />
            ) : null}
          </View>
        ) : null}
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  scroller: { marginHorizontal: -2, marginBottom: space.sm },
  row: { gap: 6, paddingHorizontal: 2 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    maxWidth: 220,
    height: 30,
    paddingHorizontal: 10,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  chipText: { flexShrink: 1 },
  detail: { gap: space.md, paddingHorizontal: space.md, paddingBottom: space.sm },
  snippet: { padding: space.md, borderRadius: radius.row },
});
