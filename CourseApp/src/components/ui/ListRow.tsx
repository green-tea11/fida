import React from 'react';
import { Pressable, StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { ChevronRight } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeProvider';
import { radius, space } from '../../theme/tokens';
import { AppText } from './AppText';
import { Icon, IconComponent } from './Icon';

export interface ListRowProps {
  title: string;
  subtitle?: string;
  icon?: IconComponent;
  /** Свой элемент слева вместо иконки (аватар). */
  leading?: React.ReactNode;
  /** Справа: короткий текст (дата, счётчик) или свой элемент. */
  meta?: string;
  right?: React.ReactNode;
  chevron?: boolean;
  selected?: boolean;
  destructive?: boolean;
  dense?: boolean;
  onPress?: () => void;
  onLongPress?: () => void;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  subtitleLines?: number;
  accessibilityLabel?: string;
}

export function ListRow({
  title,
  subtitle,
  icon,
  leading,
  meta,
  right,
  chevron = false,
  selected = false,
  destructive = false,
  dense = false,
  onPress,
  onLongPress,
  disabled = false,
  style,
  subtitleLines = 1,
  accessibilityLabel,
}: ListRowProps) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={350}
      disabled={disabled || (!onPress && !onLongPress)}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={accessibilityLabel ?? [title, subtitle, meta].filter(Boolean).join(', ')}
      accessibilityState={{ selected, disabled }}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        styles.row,
        dense ? styles.dense : styles.regular,
        (selected || pressed || hovered) && { backgroundColor: selected ? colors.active : colors.sunken },
        disabled && { opacity: 0.45 },
        style,
      ]}
    >
      {leading ?? null}
      {icon && !leading ? (
        <View style={styles.icon}>
          <Icon icon={icon} size={20} color={destructive ? 'negative' : 'text'} />
        </View>
      ) : null}
      <View style={styles.body}>
        <AppText variant={dense ? 'small' : 'body'} tone={destructive ? 'negative' : 'text'} numberOfLines={1}>
          {title}
        </AppText>
        {subtitle ? (
          <AppText variant="meta" tone="muted" numberOfLines={subtitleLines}>
            {subtitle}
          </AppText>
        ) : null}
      </View>
      {meta ? (
        <AppText variant="meta" tone="muted" numberOfLines={1}>
          {meta}
        </AppText>
      ) : null}
      {right}
      {chevron ? <Icon icon={ChevronRight} size={18} color="faint" /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.md,
    borderRadius: radius.row,
  },
  regular: { minHeight: 56, paddingVertical: space.sm },
  dense: { minHeight: 40, paddingVertical: space.xs + 2 },
  icon: { width: 24, alignItems: 'center' },
  body: { flex: 1, gap: 2 },
});
