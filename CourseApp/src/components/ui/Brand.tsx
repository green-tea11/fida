import React from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { useTheme } from '../../theme/ThemeProvider';
import { APP_NAME } from '../../config/app';
import { initials } from '../../lib/format';
import { AppText } from './AppText';
import { BOWLS, PATHS, STROKE, TITTLE_DOTS, VIEW_BOXES } from './brandGeometry';

type Letters = keyof typeof VIEW_BOXES;

/** Знак, нарисованный из геометрии docs/brand: буквы из линий, точка над «i» — шар из точек. */
function Mark({ letters, height, color }: { letters: Letters; height: number; color?: string }) {
  const { colors } = useTheme();
  const ink = color ?? colors.accent;
  const [x, y, w, h] = VIEW_BOXES[letters];
  const glyphs = letters === 'fida' ? (['f', 'i', 'd', 'a'] as const) : (['f', 'i'] as const);
  return (
    <Svg width={(height * w) / h} height={height} viewBox={`${x} ${y} ${w} ${h}`} accessibilityLabel={APP_NAME}>
      {glyphs.flatMap((glyph) =>
        PATHS[glyph].map((d) => (
          <Path key={`${glyph}-${d}`} d={d} stroke={ink} strokeWidth={STROKE} strokeLinecap="round" fill="none" />
        )),
      )}
      {letters === 'fida'
        ? BOWLS.map((bowl) => (
            <Circle key={bowl.cx} cx={bowl.cx} cy={bowl.cy} r={bowl.r} stroke={ink} strokeWidth={STROKE} fill="none" />
          ))
        : null}
      {TITTLE_DOTS.map((dot) => (
        <Circle key={`${dot.cx}-${dot.cy}`} cx={dot.cx} cy={dot.cy} r={dot.r} fill={ink} fillOpacity={dot.o} />
      ))}
    </Svg>
  );
}

/** Знак продукта — монограмма «fi» (иконка приложения, заставка, экраны ожидания). */
export function Logo({ size = 28, color }: { size?: number; color?: string }) {
  return <Mark letters="fi" height={size} color={color} />;
}

/** Надпись «fida»; size — примерно кегль соседнего текста, высота знака подбирается под него. */
export function Wordmark({ size = 22 }: { size?: number }) {
  return (
    <View style={styles.wordmark} accessibilityLabel={APP_NAME}>
      <Mark letters="fida" height={Math.round(size * 1.45)} />
    </View>
  );
}

export function Avatar({ name, size = 32 }: { name: string; size?: number }) {
  const { colors } = useTheme();
  return (
    <View
      style={[styles.avatar, { width: size, height: size, borderRadius: size / 2, backgroundColor: colors.sunken }]}
      accessibilityElementsHidden
    >
      <AppText variant="label" style={{ fontSize: size * 0.4, lineHeight: size * 0.5 }}>
        {initials(name)}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  wordmark: { flexDirection: 'row', alignItems: 'center' },
  avatar: { alignItems: 'center', justifyContent: 'center' },
});
