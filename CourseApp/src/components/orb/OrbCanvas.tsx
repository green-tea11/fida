/**
 * Анимированный шар из точек — порт thinking-orbs (© Jakub Antalik, MIT, github.com/Jakubantalik/thinking-orbs)
 * на React Native Skia, по образцу авторского порта `ports/react-native/thinking-orbs-native`.
 *
 * Геометрию не переписываем: каждый кадр строит тот же движок `thinking-orbs/engine`, что и веб-версия,
 * а здесь только переводим список точек в вызовы Skia. Отличия от авторского порта:
 * - цвета из нашей палитры (нейтральный белый; акцентный тон — чистый белый) вместо серого автора;
 * - шар любого размера: берём настройку 64 или 20 и рисуем в нужных пикселях (движок масштабирует сам);
 * - кадр передаётся в Skia через shared value Reanimated, без перерисовки React 60 раз в секунду.
 */
import { useEffect, useMemo, useState } from 'react';
import { AccessibilityInfo, AppState, View } from 'react-native';
import { Canvas, PaintStyle, Picture, Skia, createPicture } from '@shopify/react-native-skia';
import { useSharedValue } from 'react-native-reanimated';
import { MODE_FRAMES, resolvePreset } from 'thinking-orbs/engine';
import { palette } from '../../theme/tokens';
import { denserOrb } from './orbStates';
import type { OrbProps } from './types';

/** Кадр, который видят те, кто отключил анимацию в системе, — тот же момент, что у веб-версии. */
const REDUCED_MOTION_T = 0.6;

const hexToRgb = (hex: string): [number, number, number] => {
  const value = parseInt(hex.slice(1), 16);
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
};

const mix = (a: [number, number, number], b: [number, number, number], t: number): [number, number, number] => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

/** Акцентный тон — на треть ближе к основному тексту, чтобы дальние точки не тонули в чёрном. */
const INK = {
  ink: hexToRgb(palette.text),
  accent: mix(hexToRgb(palette.accent), hexToRgb(palette.text), 0.35),
} as const;

/** С этого размера автору не хватает точек: настройка рассчитана на 64 px. */
const LARGE_ORB = 160;
const LARGE_DENSITY = 1.5;

const nowSeconds = () => (globalThis.performance?.now?.() ?? Date.now()) / 1000;

/** Шар не крутится, когда приложение свёрнуто: экономим батарею. */
function useAppActive(): boolean {
  const [active, setActive] = useState(AppState.currentState !== 'background');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => setActive(state === 'active'));
    return () => sub.remove();
  }, []);
  return active;
}

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => alive && setReduced(value))
      .catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);
  return reduced;
}

export default function OrbCanvas({ state, size, tuning = 64, tone = 'ink', speed = 1, paused = false }: OrbProps) {
  const reduced = useReducedMotion();
  const appActive = useAppActive();
  const empty = useMemo(() => createPicture(() => undefined, Skia.XYWHRect(0, 0, size, size)), [size]);
  const picture = useSharedValue(empty);

  // Одна кисть на проход, меняем её на месте: новая кисть на каждую точку — ~600 объектов за кадр
  const paints = useMemo(() => ({ fill: Skia.Paint(), stroke: Skia.Paint() }), []);
  const { mode, speed: baseSpeed, opts } = useMemo(() => {
    const preset = resolvePreset(state, tuning);
    const dense = tuning === 64 && size >= LARGE_ORB;
    return dense ? { ...preset, opts: denserOrb(preset.opts, LARGE_DENSITY) } : preset;
  }, [size, state, tuning]);
  const effectiveSpeed = baseSpeed * speed;

  useEffect(() => {
    const { fill, stroke } = paints;
    fill.setAntiAlias(true);
    stroke.setAntiAlias(true);
    stroke.setStyle(PaintStyle.Stroke);
    const build = MODE_FRAMES[mode];
    const [r, g, b] = INK[tone];
    const rgba = new Float32Array(4);

    const setInk = (paint: typeof fill, white: number, alpha: number) => {
      // движок даёт «бумажную» чернильность; на тёмном фоне зеркалим её — ближние точки светлее
      const level = Math.round((1 - Math.min(1, Math.max(0, white))) * 255) / 255;
      rgba[0] = r * level;
      rgba[1] = g * level;
      rgba[2] = b * level;
      rgba[3] = alpha;
      paint.setColor(rgba);
    };

    const record = (t: number) => {
      const frame = build(size, t, opts);
      picture.value = createPicture((canvas) => {
        // сначала линии, чтобы узлы лежали поверх своих связей
        for (const line of frame.lines) {
          setInk(stroke, line.white, line.a ?? 1);
          stroke.setStrokeWidth(line.w);
          canvas.drawLine(line.x1, line.y1, line.x2, line.y2, stroke);
        }
        // точки движок уже отсортировал по глубине
        for (const dot of frame.dots) {
          setInk(fill, dot.white, dot.a ?? 1);
          canvas.drawCircle(dot.x, dot.y, dot.r, fill);
        }
      }, Skia.XYWHRect(0, 0, size, size));
    };

    if (reduced) {
      record(REDUCED_MOTION_T);
      return undefined;
    }
    // один кадр рисуем всегда — даже на паузе шар не пустой
    record(nowSeconds() * effectiveSpeed);
    if (paused || !appActive) return undefined;

    let frameId = 0;
    let running = true;
    const loop = () => {
      record(nowSeconds() * effectiveSpeed);
      if (running) frameId = requestAnimationFrame(loop);
    };
    frameId = requestAnimationFrame(loop);
    return () => {
      running = false;
      cancelAnimationFrame(frameId);
    };
  }, [appActive, effectiveSpeed, mode, opts, paints, paused, picture, reduced, size, tone]);

  return (
    <View style={{ width: size, height: size }} pointerEvents="none">
      <Canvas style={{ width: size, height: size }}>
        <Picture picture={picture} />
      </Canvas>
    </View>
  );
}
