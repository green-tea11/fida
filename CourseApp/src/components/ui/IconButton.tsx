import React from 'react';
import { Pressable, StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { useTheme } from '../../theme/ThemeProvider';
import { layout, Palette, radius } from '../../theme/tokens';
import { AppText } from './AppText';
import { Icon, IconComponent } from './Icon';

export interface IconButtonProps {
  icon: IconComponent;
  label: string;
  onPress?: () => void;
  onLongPress?: () => void;
  variant?: 'plain' | 'filled' | 'outline' | 'tonal';
  size?: number;
  iconSize?: number;
  color?: keyof Palette;
  disabled?: boolean;
  badge?: number;
  style?: StyleProp<ViewStyle>;
}

/** Круглая кнопка-иконка с зоной нажатия не меньше 44 pt. Подпись обязательна — для экранного диктора. */
export function IconButton({
  icon,
  label,
  onPress,
  onLongPress,
  variant = 'plain',
  size = 40,
  iconSize = 20,
  color,
  disabled = false,
  badge,
  style,
}: IconButtonProps) {
  const { colors } = useTheme();
  const look = {
    plain: { bg: 'transparent', border: 'transparent', ink: colors[color ?? 'text'] },
    filled: { bg: colors.primary, border: colors.primary, ink: colors[color ?? 'onPrimary'] },
    outline: { bg: colors.raised, border: colors.control, ink: colors[color ?? 'text'] },
    tonal: { bg: colors.sunken, border: colors.sunken, ink: colors[color ?? 'text'] },
  }[variant];
  const slop = Math.max(0, (layout.hit - size) / 2);

  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled}
      hitSlop={slop}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        styles.base,
        { width: size, height: size, backgroundColor: look.bg, borderColor: look.border },
        variant === 'plain' && (pressed || hovered) && { backgroundColor: colors.active },
        variant !== 'plain' && pressed && { opacity: 0.8 },
        disabled && { opacity: 0.35 },
        style,
      ]}
    >
      <Icon icon={icon} size={iconSize} color={look.ink} />
      {badge ? (
        <View style={[styles.badge, { backgroundColor: colors.accent, borderColor: colors.ground }]}>
          <AppText variant="caption" style={{ color: colors.onAccent, fontSize: 10, lineHeight: 12 }}>
            {badge > 9 ? '9+' : badge}
          </AppText>
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth * 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    position: 'absolute',
    top: -2,
    right: -2,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
