/**
 * Дизайн-токены Fida — «mono black».
 * Чистый чёрный и нейтральный белый, без тёплого оттенка и без золота: ни пафоса, ни декора.
 * Акцент — сам белый. Глубина — тонкими светлыми линиями, а не тенями.
 * Живое в интерфейсе — шары из точек (thinking-orbs), они и задают его характер.
 * Без градиентов, свечений и стекла.
 */

/** Приложение всегда тёмное: так задумано, светлой темы нет. */
export type ColorScheme = 'dark';

export interface Palette {
  ground: string; // фон экрана
  surface: string; // панели, боковое меню
  raised: string; // поле ввода, всплывающие листы
  sunken: string; // пузырь пользователя, поля
  active: string; // выбранная строка меню
  border: string;
  rule: string;
  control: string; // рамка полей ввода
  text: string;
  muted: string;
  faint: string;
  accent: string;
  accentSoft: string;
  onAccent: string;
  primary: string; // заливка главной кнопки
  onPrimary: string;
  positive: string;
  negative: string;
  warning: string;
  pillPositiveBg: string;
  pillPositiveInk: string;
  pillNegativeBg: string;
  pillNegativeInk: string;
  pillWarningBg: string;
  pillWarningInk: string;
  pillNeutralBg: string;
  pillNeutralInk: string;
  scrim: string;
  shadow: string;
}

export const palette: Palette = {
  ground: '#000000',
  surface: '#0a0a0a',
  raised: '#111111',
  sunken: '#161616',
  active: '#1c1c1c',
  border: 'rgba(255,255,255,0.09)',
  rule: 'rgba(255,255,255,0.06)',
  control: 'rgba(255,255,255,0.16)',
  text: '#f4f4f4',
  muted: '#a1a1a1',
  faint: '#777777',
  accent: '#ffffff',
  accentSoft: '#1f1f1f',
  onAccent: '#000000',
  primary: '#f4f4f4',
  onPrimary: '#000000',
  positive: '#d4d4d4',
  negative: '#ff6b6b',
  warning: '#c8c8c8',
  pillPositiveBg: '#1a1a1a',
  pillPositiveInk: '#f4f4f4',
  pillNegativeBg: '#241212',
  pillNegativeInk: '#ff8a8a',
  pillWarningBg: '#1a1a1a',
  pillWarningInk: '#c8c8c8',
  pillNeutralBg: '#121212',
  pillNeutralInk: '#8a8a8a',
  scrim: 'rgba(0,0,0,0.72)',
  shadow: '#000000',
};

export const fonts = {
  regular: 'Onest_400Regular',
  medium: 'Onest_500Medium',
  semibold: 'Onest_600SemiBold',
} as const;

/** Шкала: 11 / 12 / 13 / 14 / 16 / 22 / 24 / 30 / 40. Один гротеск Onest — без засечек и украшений. */
export const type = {
  greeting: { fontFamily: fonts.medium, fontSize: 24, lineHeight: 30, letterSpacing: -0.5 },
  display: { fontFamily: fonts.medium, fontSize: 40, lineHeight: 44, letterSpacing: -1.4 },
  pageTitle: { fontFamily: fonts.semibold, fontSize: 30, lineHeight: 36, letterSpacing: -0.9 },
  /** Подпись раздела: мелкие прописные с разрядкой. */
  eyebrow: { fontFamily: fonts.medium, fontSize: 11, lineHeight: 14, letterSpacing: 1.4, textTransform: 'uppercase' },
  title: { fontFamily: fonts.semibold, fontSize: 22, lineHeight: 28, letterSpacing: -0.2 },
  section: { fontFamily: fonts.semibold, fontSize: 16, lineHeight: 22 },
  body: { fontFamily: fonts.regular, fontSize: 16, lineHeight: 24 },
  bodyMedium: { fontFamily: fonts.medium, fontSize: 16, lineHeight: 24 },
  label: { fontFamily: fonts.medium, fontSize: 14, lineHeight: 20 },
  small: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 20 },
  meta: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 18 },
  caption: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 16 },
} as const;

export type TypeVariant = keyof typeof type;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24, xxxl: 32 } as const;

/** Собранные радиусы: панели 18, контролы — пилюли, вложенные радиусы уменьшаются. */
export const radius = { card: 18, sheet: 22, composer: 24, bubble: 20, media: 14, row: 12, field: 14, pill: 999 } as const;

export const layout = { headerHeight: 52, hit: 44, maxReadable: 720 } as const;

export const motion = { fast: 140, base: 220, slow: 320 } as const;
