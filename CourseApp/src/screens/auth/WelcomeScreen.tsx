import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BookOpen, CalendarClock, Mic } from 'lucide-react-native';
import { api } from '../../api/endpoints';
import { useAuth } from '../../state/AuthProvider';
import { useTheme } from '../../theme/ThemeProvider';
import { space, type as typeScale } from '../../theme/tokens';
import type { RootScreenProps } from '../../navigation/types';
import { AppText, Button, Icon, IconComponent, Wordmark } from '../../components/ui';
import { ThinkingOrb } from '../../components/orb/ThinkingOrb';

const POINTS: readonly { icon: IconComponent; title: string; body: string }[] = [
  {
    icon: BookOpen,
    title: 'Библиотека без предела',
    body: 'Загружайте сколько угодно документов — под ответом видно, из какого файла и фрагмента взят каждый факт.',
  },
  {
    icon: CalendarClock,
    title: 'Работает, пока вас нет',
    body: 'Поручите задачу по расписанию: сводка новостей утром, проверка сайта каждый час.',
  },
  {
    icon: Mic,
    title: 'Слышит и видит',
    body: 'Говорите голосом, показывайте камеру, присылайте фото и короткие видео.',
  },
];

const hostOf = (url: string) => url.replace(/^https?:\/\//, '');
const WIDE_LAYOUT = 768;
const WELCOME_ORB = 200;

/** Открыта ли регистрация на текущем сервере. Пока не знаем (или сервер старый) — считаем, что открыта. */
function useRegistrationOpen(serverUrl: string): boolean {
  const [open, setOpen] = useState(true);
  useEffect(() => {
    let alive = true;
    setOpen(true);
    api
      .config()
      .then((config) => alive && setOpen(config.registration !== false))
      .catch(() => undefined); // сервер недоступен — об этом скажет экран входа
    return () => {
      alive = false;
    };
  }, [serverUrl]);
  return open;
}

export function WelcomeScreen({ navigation }: RootScreenProps<'Welcome'>) {
  const { colors } = useTheme();
  const { serverUrl } = useAuth();
  const { width } = useWindowDimensions();
  const registrationOpen = useRegistrationOpen(serverUrl);
  // На телефоне кнопки прижаты к низу экрана, на широком — идут сразу за текстом
  const docked = width < WIDE_LAYOUT;
  const actions = (
    <View style={[styles.actions, !docked && styles.actionsInline]}>
      {registrationOpen ? (
        <>
          <Button label="Создать аккаунт" onPress={() => navigation.navigate('SignUp')} block />
          <Button label="Войти" variant="secondary" onPress={() => navigation.navigate('SignIn')} block />
        </>
      ) : (
        <>
          <Button label="Войти" onPress={() => navigation.navigate('SignIn')} block />
          <AppText variant="meta" tone="muted" center>
            Регистрация на этом сервере закрыта — войдите с аккаунтом, который выдал владелец.
          </AppText>
        </>
      )}
      <AppText
        variant="meta"
        tone="muted"
        center
        onPress={() => navigation.navigate('Server')}
        accessibilityRole="button"
        style={styles.server}
      >
        Сервер {hostOf(serverUrl)} · <AppText variant="meta" tone="text" style={styles.link}>изменить</AppText>
      </AppText>
    </View>
  );
  return (
    <SafeAreaView style={[styles.root, { backgroundColor: colors.ground }]}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.column}>
          <Wordmark />
          {/* тот же дышащий шар, что встречает в пустом чате, — узнаваемый образ приложения */}
          <View style={styles.hero} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <ThinkingOrb state="breathing" size={WELCOME_ORB} />
          </View>
          <AppText style={[typeScale.pageTitle, { color: colors.text }]} accessibilityRole="header">
            Помнит всё, что вы ему доверили
          </AppText>
          <AppText variant="body" tone="muted">
            Чат с памятью о ваших документах, проектах и прошлых разговорах. Работает на вашем собственном сервере.
          </AppText>

          <View style={[styles.points, { borderTopColor: colors.border }]}>
            {POINTS.map((point) => (
              <View key={point.title} style={[styles.point, { borderBottomColor: colors.border }]}>
                <Icon icon={point.icon} size={20} color="accent" />
                <View style={styles.pointBody}>
                  <AppText variant="bodyMedium">{point.title}</AppText>
                  <AppText variant="small" tone="muted">
                    {point.body}
                  </AppText>
                </View>
              </View>
            ))}
          </View>
          {docked ? null : actions}
        </View>
      </ScrollView>
      {docked ? actions : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { flexGrow: 1, paddingHorizontal: space.xl, paddingTop: space.xl, paddingBottom: space.xl, alignItems: 'center' },
  column: { width: '100%', maxWidth: 480, gap: space.lg },
  hero: { alignSelf: 'center', width: WELCOME_ORB, height: WELCOME_ORB, marginVertical: space.lg },
  points: { marginTop: space.lg, borderTopWidth: StyleSheet.hairlineWidth * 2 },
  point: {
    flexDirection: 'row',
    gap: space.lg,
    paddingVertical: space.lg,
    borderBottomWidth: StyleSheet.hairlineWidth * 2,
  },
  pointBody: { flex: 1, gap: 2 },
  actions: {
    gap: space.sm,
    paddingHorizontal: space.xl,
    paddingTop: space.md,
    paddingBottom: space.lg,
    width: '100%',
    maxWidth: 480 + space.xl * 2,
    alignSelf: 'center',
  },
  actionsInline: { paddingHorizontal: 0, marginTop: space.lg },
  server: { marginTop: space.sm },
  link: { textDecorationLine: 'underline' },
});
