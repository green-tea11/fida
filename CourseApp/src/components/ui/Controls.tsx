import React, { useEffect } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useTheme } from '../../theme/ThemeProvider';
import { motion, radius, space } from '../../theme/tokens';
import { tap } from '../../lib/haptics';
import { AppText } from './AppText';
import { Icon, IconComponent } from './Icon';

/** Переключатель. Включённое состояние — единственное место, где акцент заливает элемент. */
export function Toggle({
  value,
  onChange,
  label,
  disabled = false,
}: {
  value: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  const { colors } = useTheme();
  const progress = useSharedValue(value ? 1 : 0);
  useEffect(() => {
    progress.value = withTiming(value ? 1 : 0, { duration: motion.fast });
  }, [value, progress]);
  const knob = useAnimatedStyle(() => ({ transform: [{ translateX: progress.value * 18 }] }));

  return (
    <Pressable
      onPress={() => {
        tap();
        onChange(!value);
      }}
      disabled={disabled}
      hitSlop={8}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled }}
      style={[
        styles.track,
        { backgroundColor: value ? colors.accent : colors.control },
        disabled && { opacity: 0.4 },
      ]}
    >
      {/* включено — белая дорожка с чёрной ручкой, выключено — тёмная дорожка со светло-серой */}
      <Animated.View style={[styles.knob, { backgroundColor: value ? colors.onAccent : colors.muted }, knob]} />
    </Pressable>
  );
}

/** Пилюля-переключатель режима: «Поиск», «Изображение». */
export function Chip({
  label,
  icon,
  selected = false,
  onPress,
  disabled = false,
  compact = false,
}: {
  label: string;
  icon?: IconComponent;
  selected?: boolean;
  onPress?: () => void;
  disabled?: boolean;
  /** Только значок (подпись остаётся для экранного диктора) — для узких экранов. */
  compact?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={() => {
        tap();
        onPress?.();
      }}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected, disabled }}
      style={({ pressed }) => [
        styles.chip,
        compact && icon ? styles.chipCompact : null,
        {
          backgroundColor: selected ? colors.accentSoft : 'transparent',
          borderColor: selected ? colors.accentSoft : colors.border,
        },
        pressed && { opacity: 0.75 },
        disabled && { opacity: 0.4 },
      ]}
    >
      {icon ? <Icon icon={icon} size={16} color={selected ? 'accent' : 'muted'} /> : null}
      {compact && icon ? null : (
        <AppText variant="label" tone={selected ? 'accent' : 'muted'}>
          {label}
        </AppText>
      )}
    </Pressable>
  );
}

export interface SegmentOption<T extends string | number> {
  value: T;
  label: string;
}

/** Сегментированный выбор: тема, частота задачи. */
export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  label,
}: {
  options: readonly SegmentOption<T>[];
  value: T;
  onChange: (next: T) => void;
  label: string;
}) {
  const { colors } = useTheme();
  return (
    <View
      style={[styles.segments, { backgroundColor: colors.sunken }]}
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <Pressable
            key={String(option.value)}
            onPress={() => {
              tap();
              onChange(option.value);
            }}
            accessibilityRole="radio"
            accessibilityState={{ checked: active }}
            style={[
              styles.segment,
              active && { backgroundColor: colors.raised, shadowColor: colors.shadow },
              active && styles.segmentActive,
            ]}
          >
            <AppText variant="label" tone={active ? 'text' : 'muted'} numberOfLines={1}>
              {option.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Набор пилюль с одиночным выбором, переносится на новые строки. */
export function ChoiceRow<T extends string | number>({
  options,
  value,
  onChange,
  label,
}: {
  options: readonly SegmentOption<T>[];
  value: T;
  onChange: (next: T) => void;
  label: string;
}) {
  const { colors } = useTheme();
  return (
    <View style={styles.choices} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {options.map((option) => {
        const active = option.value === value;
        return (
          <Pressable
            key={String(option.value)}
            onPress={() => {
              tap();
              onChange(option.value);
            }}
            accessibilityRole="radio"
            accessibilityState={{ checked: active }}
            style={[
              styles.choice,
              {
                backgroundColor: active ? colors.primary : colors.raised,
                borderColor: active ? colors.primary : colors.control,
              },
            ]}
          >
            <AppText variant="label" tone={active ? 'onPrimary' : 'text'}>
              {option.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: { width: 44, height: 26, borderRadius: 13, padding: 3, justifyContent: 'center' },
  knob: { width: 20, height: 20, borderRadius: 10 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 34,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  chipCompact: { width: 36, height: 36, paddingHorizontal: 0, justifyContent: 'center' },
  segments: { flexDirection: 'row', borderRadius: radius.pill, padding: 3 },
  segment: {
    flex: 1,
    minHeight: 36,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.sm,
  },
  segmentActive: { shadowOpacity: 0.08, shadowRadius: 4, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  choice: {
    minHeight: 36,
    paddingHorizontal: space.lg,
    borderRadius: radius.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
