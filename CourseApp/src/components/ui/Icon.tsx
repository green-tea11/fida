import React from 'react';
import type { LucideIcon } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeProvider';
import { Palette } from '../../theme/tokens';

export type IconComponent = LucideIcon;

export interface IconProps {
  icon: IconComponent;
  size?: number;
  color?: keyof Palette | (string & {});
  strokeWidth?: number;
}

/** Единая обёртка над lucide: толщина линии 1.75, цвет из палитры. */
export function Icon({ icon: Glyph, size = 20, color = 'text', strokeWidth = 1.75 }: IconProps) {
  const { colors } = useTheme();
  const resolved = color in colors ? colors[color as keyof Palette] : color;
  return <Glyph size={size} color={resolved} strokeWidth={strokeWidth} />;
}
