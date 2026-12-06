import React, { useEffect } from 'react';
import { DimensionValue, StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { CircleExclamationPoint } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeProvider';
import { radius, space } from '../../theme/tokens';
import { AppText } from './AppText';
import { Button } from './Button';
import { Icon } from './Icon';
import type { OrbState } from 'thinking-orbs/engine';
import { ThinkingOrb } from '../orb/ThinkingOrb';

/** Шар над пустым состоянием — крупный, чтобы экран не выглядел пустым, а «ждал». */
const EMPTY_ORB = 112;

/** Пустое состояние: что здесь будет и что сделать первым. Вместо иллюстрации — шар из точек. */
export function EmptyState({
  title,
  body,
  actionLabel,
  onAction,
  orb,
  style,
}: {
  title: string;
  body?: string;
  actionLabel?: string;
  onAction?: () => void;
  /** Рисунок шара под смысл раздела: поиск по документам, орбиты задач, нити памяти… */
  orb?: OrbState;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[styles.empty, style]}>
      {orb ? (
        <View style={styles.emptyOrb}>
          <ThinkingOrb state={orb} size={EMPTY_ORB} />
        </View>
      ) : null}
      <AppText variant="section" center>
        {title}
      </AppText>
      {body ? (
        <AppText variant="small" tone="muted" center style={styles.emptyBody}>
          {body}
        </AppText>
      ) : null}
      {actionLabel && onAction ? (
        <Button label={actionLabel} onPress={onAction} variant="secondary" size="sm" style={styles.emptyAction} />
      ) : null}
    </View>
  );
}

/** Ошибка рядом с местом, где она случилась, с возможностью повторить. */
export function InlineError({
  message,
  onRetry,
  style,
}: {
  message: string;
  onRetry?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  return (
    <View
      style={[styles.error, { backgroundColor: colors.pillNegativeBg }, style]}
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
    >
      <Icon icon={CircleExclamationPoint} size={18} color={colors.pillNegativeInk} />
      <AppText variant="small" style={[styles.errorText, { color: colors.pillNegativeInk }]}>
        {message}
      </AppText>
      {onRetry ? (
        <AppText
          variant="label"
          style={{ color: colors.pillNegativeInk, textDecorationLine: 'underline' }}
          onPress={onRetry}
          accessibilityRole="button"
        >
          Повторить
        </AppText>
      ) : null}
    </View>
  );
}

/** Заглушка на время загрузки: повторяет форму будущего содержимого. */
export function Skeleton({
  width = '100%',
  height = 14,
  rounded = 6,
  style,
}: {
  width?: DimensionValue;
  height?: number;
  rounded?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  const opacity = useSharedValue(0.55);
  useEffect(() => {
    opacity.value = withRepeat(withTiming(1, { duration: 900, easing: Easing.inOut(Easing.quad) }), -1, true);
    return () => cancelAnimation(opacity);
  }, [opacity]);
  const animated = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return (
    <Animated.View
      style={[{ width, height, borderRadius: rounded, backgroundColor: colors.sunken }, animated, style]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    />
  );
}

export function SkeletonRows({ count = 4 }: { count?: number }) {
  return (
    <View style={styles.skeletonList} accessibilityLabel="Загрузка">
      {Array.from({ length: count }, (_, index) => (
        <View key={index} style={styles.skeletonRow}>
          <Skeleton width={`${70 - (index % 3) * 12}%`} height={14} />
          <Skeleton width={`${40 + (index % 2) * 15}%`} height={11} />
        </View>
      ))}
    </View>
  );
}

export type PillTone = 'positive' | 'negative' | 'warning' | 'neutral';

export function Pill({ label, tone = 'neutral' }: { label: string; tone?: PillTone }) {
  const { colors } = useTheme();
  const map = {
    positive: [colors.pillPositiveBg, colors.pillPositiveInk],
    negative: [colors.pillNegativeBg, colors.pillNegativeInk],
    warning: [colors.pillWarningBg, colors.pillWarningInk],
    neutral: [colors.pillNeutralBg, colors.pillNeutralInk],
  } as const;
  const [bg, ink] = map[tone];
  return (
    <View style={[styles.pill, { backgroundColor: bg }]}>
      <AppText variant="caption" style={{ color: ink }}>
        {label}
      </AppText>
    </View>
  );
}

export function SectionLabel({ children, style }: { children: string; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[styles.section, style]}>
      <AppText variant="eyebrow" tone="faint" accessibilityRole="header">
        {children}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  empty: { alignItems: 'center', paddingVertical: space.xxxl, paddingHorizontal: space.xl, gap: space.sm },
  emptyBody: { maxWidth: 320 },
  emptyOrb: { marginBottom: space.md },
  emptyAction: { marginTop: space.md },
  error: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.md,
    borderRadius: radius.row,
  },
  errorText: { flex: 1 },
  skeletonList: { gap: space.xl, paddingVertical: space.md, paddingHorizontal: space.md },
  skeletonRow: { gap: space.sm },
  pill: { alignSelf: 'flex-start', paddingHorizontal: space.sm, paddingVertical: 2, borderRadius: radius.pill },
  section: { paddingHorizontal: space.md, paddingTop: space.xl, paddingBottom: space.sm },
});
