import React, { useMemo } from 'react';
import { Platform, StyleSheet } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { MarkdownStream } from '@ronradtke/react-native-markdown-display';
import type { MarkdownStyleMap } from '@ronradtke/react-native-markdown-display';
import { useTheme } from '../../theme/ThemeProvider';
import { fonts, Palette, radius, space } from '../../theme/tokens';
import { tap } from '../../lib/haptics';
import { openExternal } from '../../lib/links';
import { imageHandlers } from '../../lib/safeUrl';
import { getServerUrl } from '../../api/client';

const MONO = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'ui-monospace, Menlo, Consolas, monospace' });

/** Типографика ответа: те же размеры, что в интерфейсе; моноширинный шрифт только для кода. */
function buildStyles(colors: Palette): MarkdownStyleMap {
  const text = { fontFamily: fonts.regular, fontSize: 16, lineHeight: 25, color: colors.text };
  return StyleSheet.create({
    body: text,
    text,
    paragraph: { marginTop: 0, marginBottom: space.md, flexWrap: 'wrap', flexDirection: 'row', width: '100%' },
    heading1: { fontFamily: fonts.semibold, fontSize: 22, lineHeight: 28, marginTop: space.lg, marginBottom: space.sm, color: colors.text },
    heading2: { fontFamily: fonts.semibold, fontSize: 19, lineHeight: 26, marginTop: space.lg, marginBottom: space.sm, color: colors.text },
    heading3: { fontFamily: fonts.semibold, fontSize: 17, lineHeight: 24, marginTop: space.md, marginBottom: space.xs, color: colors.text },
    heading4: { fontFamily: fonts.semibold, fontSize: 16, lineHeight: 24, marginTop: space.md, color: colors.text },
    strong: { fontFamily: fonts.semibold, fontWeight: 'normal' },
    em: { fontStyle: 'italic' },
    link: { color: colors.accent, textDecorationLine: 'underline' },
    bullet_list: { marginBottom: space.md },
    ordered_list: { marginBottom: space.md },
    list_item: { flexDirection: 'row', marginBottom: space.xs },
    bullet_list_icon: { marginLeft: 2, marginRight: space.sm, color: colors.muted, lineHeight: 25 },
    ordered_list_icon: { marginLeft: 2, marginRight: space.sm, color: colors.muted, lineHeight: 25, fontFamily: fonts.regular },
    bullet_list_content: { flex: 1 },
    ordered_list_content: { flex: 1 },
    blockquote: {
      backgroundColor: 'transparent',
      borderLeftWidth: 3,
      borderColor: colors.control,
      paddingLeft: space.md,
      marginLeft: 0,
      marginBottom: space.md,
    },
    hr: { backgroundColor: colors.border, height: StyleSheet.hairlineWidth * 2, marginVertical: space.lg },
    code_inline: {
      fontFamily: MONO,
      fontSize: 14,
      backgroundColor: colors.sunken,
      color: colors.text,
      borderWidth: 0,
      borderRadius: 6,
      paddingHorizontal: 5,
      paddingVertical: 1,
    },
    code_block: {
      fontFamily: MONO,
      fontSize: 13,
      backgroundColor: colors.sunken,
      color: colors.text,
      borderWidth: 0,
      borderRadius: radius.row,
      padding: space.md,
      marginBottom: space.md,
    },
    fence: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.row, overflow: 'hidden', marginBottom: space.md },
    fence_header: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingHorizontal: space.md,
      paddingVertical: 6,
      backgroundColor: colors.surface,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    fence_language_label: { fontFamily: fonts.regular, fontSize: 12, color: colors.muted },
    fence_copy_button: { paddingHorizontal: 6, paddingVertical: 2 },
    fence_copy_text: { fontFamily: fonts.medium, fontSize: 12, color: colors.muted },
    fence_code: { backgroundColor: colors.sunken, padding: space.md },
    fence_token: { fontFamily: MONO, fontSize: 13, lineHeight: 20 },
    table: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.row, marginBottom: space.md, overflow: 'hidden' },
    tr: { borderBottomWidth: 1, borderColor: colors.border, flexDirection: 'row' },
    th: { flex: 1, padding: space.sm, backgroundColor: colors.surface },
    td: { flex: 1, padding: space.sm },
  }) as MarkdownStyleMap;
}

/** Обработчики вынесены на уровень модуля, чтобы не пересоздаваться на каждый токен стрима. */
const handleCopyCode = (code: string): void => {
  tap();
  void Clipboard.setStringAsync(code);
};

const handleLinkPress = (url: string): boolean => {
  void openExternal(url);
  return false;
};

export function MarkdownText({ children, streaming = false }: { children: string; streaming?: boolean }) {
  const { colors, scheme } = useTheme();
  const styles = useMemo(() => buildStyles(colors), [colors]);
  // Стабильный массив: иначе рендерер разметки пересоздаётся на каждый токен
  const serverUrl = getServerUrl();
  const allowedImages = useMemo(() => imageHandlers(serverUrl), [serverUrl]);
  return (
    <MarkdownStream
      style={styles}
      mergeStyle
      colorScheme={scheme}
      streaming={streaming}
      cursorColor={colors.text}
      allowedImageHandlers={allowedImages}
      defaultImageHandler={null}
      onCopyCode={handleCopyCode}
      onLinkPress={handleLinkPress}
    >
      {children}
    </MarkdownStream>
  );
}
