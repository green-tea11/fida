import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../theme/ThemeProvider';
import { layout, space } from '../../theme/tokens';
import { AppText } from './AppText';

export interface HeaderProps {
  title?: string;
  subtitle?: string;
  left?: React.ReactNode;
  right?: React.ReactNode;
  /** Нижняя линия, когда под шапкой прокручивается содержимое. */
  bordered?: boolean;
}

/** Шапка 52 pt: слева навигация, по центру заголовок, справа действия. */
export function Header({ title, subtitle, left, right, bordered = false }: HeaderProps) {
  const { colors } = useTheme();
  return (
    <View
      style={[
        styles.bar,
        { backgroundColor: colors.ground, borderBottomColor: bordered ? colors.border : 'transparent' },
      ]}
    >
      <View style={styles.side}>{left}</View>
      <View style={styles.center} pointerEvents="none">
        {title ? (
          <AppText variant="section" numberOfLines={1} center accessibilityRole="header">
            {title}
          </AppText>
        ) : null}
        {subtitle ? (
          <AppText variant="caption" tone="muted" numberOfLines={1} center>
            {subtitle}
          </AppText>
        ) : null}
      </View>
      <View style={[styles.side, styles.right]}>{right}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    height: layout.headerHeight,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  side: { minWidth: 88, flexDirection: 'row', alignItems: 'center', gap: space.xs },
  right: { justifyContent: 'flex-end' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
