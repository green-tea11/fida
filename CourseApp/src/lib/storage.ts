import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Хранилище настроек. Секреты (токен) — в Keychain/Keystore через SecureStore,
 * на вебе SecureStore недоступен — там localStorage.
 */
const secureAvailable = Platform.OS !== 'web';

export const storage = {
  async get(key: string): Promise<string | null> {
    try {
      return await AsyncStorage.getItem(key);
    } catch {
      return null;
    }
  },
  async set(key: string, value: string): Promise<void> {
    try {
      await AsyncStorage.setItem(key, value);
    } catch {
      // настройки не критичны: при ошибке записи остаётся значение по умолчанию
    }
  },
  async remove(key: string): Promise<void> {
    try {
      await AsyncStorage.removeItem(key);
    } catch {
      // игнорируем: ключа может не быть
    }
  },
};

const SECURE_KEY_PATTERN = /[^A-Za-z0-9._-]/g;
const safeKey = (key: string) => key.replace(SECURE_KEY_PATTERN, '_');

export const secureStorage = {
  async get(key: string): Promise<string | null> {
    if (!secureAvailable) return storage.get(key);
    try {
      return await SecureStore.getItemAsync(safeKey(key));
    } catch {
      return null;
    }
  },
  async set(key: string, value: string): Promise<void> {
    if (!secureAvailable) return storage.set(key, value);
    await SecureStore.setItemAsync(safeKey(key), value);
  },
  async remove(key: string): Promise<void> {
    if (!secureAvailable) return storage.remove(key);
    try {
      await SecureStore.deleteItemAsync(safeKey(key));
    } catch {
      // ключа может не быть
    }
  },
};
