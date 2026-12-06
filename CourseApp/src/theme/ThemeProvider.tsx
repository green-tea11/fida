import React, { createContext, useContext } from 'react';
import { ColorScheme, Palette, palette } from './tokens';

interface ThemeValue {
  scheme: ColorScheme;
  colors: Palette;
}

/** Оформление одно — «premium black»; контекст оставлен, чтобы экраны не зависели от того, откуда цвета. */
const THEME: ThemeValue = { scheme: 'dark', colors: palette };
const ThemeContext = createContext<ThemeValue>(THEME);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  return <ThemeContext.Provider value={THEME}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeValue {
  return useContext(ThemeContext);
}
