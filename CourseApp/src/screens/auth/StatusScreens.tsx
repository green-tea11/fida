import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '../../state/AuthProvider';
import { useTheme } from '../../theme/ThemeProvider';
import { space } from '../../theme/tokens';
import type { RootScreenProps } from '../../navigation/types';
import { AppText, Button, Logo } from '../../components/ui';
import { AuthForm } from './AuthForm';
import { ThinkingOrb } from '../../components/orb/ThinkingOrb';

export function SplashScreen() {
  const { colors } = useTheme();
  return (
    <View style={[styles.center, { backgroundColor: colors.ground }]} accessibilityLabel="Загрузка">
      <Logo size={44} />
      {/* приложение связывается с сервером — созвездие из точек */}
      <View style={styles.spinner} accessible accessibilityLabel="Подключаюсь к серверу">
        <ThinkingOrb state="connecting" size={72} />
      </View>
    </View>
  );
}

/** Сервер не отвечает: объясняем, что проверить, и даём повторить. */
export function UnreachableScreen({ navigation }: RootScreenProps<'Unreachable'>) {
  const { colors } = useTheme();
  const { serverUrl, retry, signOut } = useAuth();
  const [busy, setBusy] = useState(false);

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: colors.ground }]}>
      <View style={styles.column}>
        <Logo size={36} />
        <AppText variant="title" accessibilityRole="header">
          Сервер не отвечает
        </AppText>
        <AppText variant="body" tone="muted">
          Не удаётся связаться с {serverUrl}. Проверьте, что сервер запущен на компьютере, а телефон подключён к той же сети
          Wi-Fi.
        </AppText>
        <View style={styles.actions}>
          <Button
            label="Повторить"
            loading={busy}
            onPress={async () => {
              setBusy(true);
              await retry();
              setBusy(false);
            }}
            block
          />
          <Button label="Изменить адрес сервера" variant="secondary" onPress={() => navigation.navigate('Server')} block />
          <Button label="Выйти из аккаунта" variant="ghost" onPress={() => void signOut()} />
        </View>
      </View>
    </SafeAreaView>
  );
}

export const SignInScreen = () => <AuthForm mode="signIn" />;
export const SignUpScreen = () => <AuthForm mode="signUp" />;

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'center' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  spinner: { marginTop: space.xl },
  column: { width: '100%', maxWidth: 420, alignSelf: 'center', paddingHorizontal: space.xl, gap: space.lg },
  actions: { gap: space.sm, marginTop: space.lg },
});
