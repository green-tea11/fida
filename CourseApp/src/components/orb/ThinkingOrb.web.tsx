import React from 'react';
import { View } from 'react-native';
import { WithSkiaWeb } from '@shopify/react-native-skia/lib/module/web';
import type { OrbProps } from './types';

/**
 * В браузере Skia работает через CanvasKit (WebAssembly, ~8 МБ в public/canvaskit.wasm).
 * Грузим его только при первом показе шара, а модуль со Skia подключаем после загрузки —
 * иначе Skia обратится к ещё не загруженному CanvasKit.
 */
export function ThinkingOrb(props: OrbProps) {
  return (
    <WithSkiaWeb
      getComponent={() => import('./OrbCanvas')}
      opts={{ locateFile: (file: string) => `/${file}` }}
      fallback={<View style={{ width: props.size, height: props.size }} />}
      componentProps={props}
    />
  );
}
