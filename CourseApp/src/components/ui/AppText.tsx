import React from 'react';
import { Text, TextProps, StyleSheet } from 'react-native';
import { useTheme } from '../../theme/ThemeProvider';
import { Palette, type as typeScale, TypeVariant } from '../../theme/tokens';

export type TextTone = 'text' | 'muted' | 'faint' | 'accent' | 'negative' | 'positive' | 'warning' | 'onPrimary';

export interface AppTextProps extends TextProps {
  variant?: TypeVariant;
  tone?: TextTone;
  center?: boolean;
}

const toneColor = (colors: Palette, tone: TextTone): string => colors[tone];

export function AppText({ variant = 'body', tone = 'text', center, style, ...rest }: AppTextProps) {
  const { colors } = useTheme();
  return (
    <Text
      {...rest}
      style={[typeScale[variant], { color: toneColor(colors, tone) }, center && styles.center, style]}
    />
  );
}

const styles = StyleSheet.create({ center: { textAlign: 'center' } });
