import { Platform } from 'react-native';
import * as Haptics from 'expo-haptics';

/** Лёгкая тактильная отдача на телефоне; в браузере — ничего. */
export const tap = (): void => {
  if (Platform.OS === 'web') return;
  void Haptics.selectionAsync().catch(() => undefined);
};

export const success = (): void => {
  if (Platform.OS === 'web') return;
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
};
