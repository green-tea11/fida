import React from 'react';
import OrbCanvas from './OrbCanvas';
import type { OrbProps } from './types';

/** На телефоне Skia встроена в Expo Go — рисуем сразу. Для браузера — ThinkingOrb.web.tsx. */
export function ThinkingOrb(props: OrbProps) {
  return <OrbCanvas {...props} />;
}
