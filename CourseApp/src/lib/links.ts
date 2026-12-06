import { Linking } from 'react-native';
import { isSafeExternalUrl } from './safeUrl';

export { isSafeExternalUrl };

/** Открывает ссылку во внешнем приложении, только если она безопасна. */
export async function openExternal(url: string): Promise<boolean> {
  if (!isSafeExternalUrl(url)) return false;
  try {
    await Linking.openURL(url.trim());
    return true;
  } catch {
    return false;
  }
}
