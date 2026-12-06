import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Constants from 'expo-constants';
import { LogOut, Server, Trash } from 'lucide-react-native';
import { errorMessage } from '../api/client';
import { api } from '../api/endpoints';
import { useAuth } from '../state/AuthProvider';
import { useAppData } from '../state/AppDataProvider';
import { useTheme } from '../theme/ThemeProvider';
import { radius, space, type as typeScale } from '../theme/tokens';
import { APP_NAME } from '../config/app';
import { confirmAction } from '../lib/dialogs';
import { plural } from '../lib/format';
import type { RootScreenProps } from '../navigation/types';
import {
  AppText,
  Avatar,
  Button,
  InlineError,
  ListRow,
  Pill,
  Screen,
  SectionLabel,
  Sheet,
  TextField,
} from '../components/ui';

const FEATURE_LABELS: readonly { key: keyof NonNullable<ReturnType<typeof useAppData>['config']>['features']; label: string }[] = [
  { key: 'webSearch', label: 'Поиск в интернете' },
  { key: 'imageGeneration', label: 'Генерация изображений' },
  { key: 'vision', label: 'Понимание фото' },
  { key: 'video', label: 'Понимание видео' },
  { key: 'transcription', label: 'Распознавание речи' },
  { key: 'speech', label: 'Голос ответа' },
];

export function SettingsScreen({ navigation }: RootScreenProps<'Settings'>) {
  const { colors } = useTheme();
  const { user, setUser, signOut, deleteAccount, serverUrl } = useAuth();
  const { config, stats } = useAppData();
  const [name, setName] = useState(user?.name ?? '');
  const [savingName, setSavingName] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const saveName = async () => {
    if (!name.trim() || name.trim() === user?.name) return;
    setSavingName(true);
    setError(null);
    try {
      const result = await api.me.update({ name: name.trim() });
      setUser(result.user);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSavingName(false);
    }
  };

  const confirmDelete = async () => {
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteAccount(password);
    } catch (err) {
      setDeleteError(errorMessage(err));
      setDeleting(false);
    }
  };

  const figures: readonly [readonly [string, string, string], number | undefined][] = [
    [['чат', 'чата', 'чатов'], stats?.chats],
    [['документ', 'документа', 'документов'], stats?.documents],
    [['фрагмент', 'фрагмента', 'фрагментов'], stats?.chunks],
    [['факт о вас', 'факта о вас', 'фактов о вас'], stats?.memories],
    [['задача', 'задачи', 'задач'], stats?.tasks],
  ];

  return (
    <Screen title="Настройки">
      <View style={styles.profile}>
        <Avatar name={user?.name ?? ''} size={56} />
        <View style={styles.flex}>
          <AppText variant="title">{user?.name}</AppText>
          <AppText variant="small" tone="muted">
            {user?.email}
          </AppText>
        </View>
      </View>

      <SectionLabel style={styles.section}>Аккаунт</SectionLabel>
      <View style={styles.nameRow}>
        <View style={styles.flex}>
          <TextField value={name} onChangeText={setName} maxLength={80} accessibilityLabel="Имя" returnKeyType="done" onSubmitEditing={() => void saveName()} />
        </View>
        <Button label="Сохранить" variant="secondary" onPress={() => void saveName()} loading={savingName} disabled={!name.trim() || name.trim() === user?.name} />
      </View>
      {error ? <InlineError message={error} style={styles.gap} /> : null}

      <SectionLabel style={styles.section}>Ваши данные</SectionLabel>
      <View style={[styles.figures, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        {figures.map(([forms, value]) => (
          <View key={forms[2]} style={styles.figure}>
            <AppText style={[typeScale.display, styles.figureValue]}>{value === undefined ? '—' : value.toLocaleString('ru-RU')}</AppText>
            <AppText variant="meta" tone="muted" numberOfLines={1}>
              {plural(value ?? 0, forms)}
            </AppText>
          </View>
        ))}
      </View>

      <SectionLabel style={styles.section}>Сервер</SectionLabel>
      <ListRow icon={Server} title={serverUrl.replace(/^https?:\/\//, '')} subtitle={config ? `Модель: ${config.chatModel}` : 'Конфигурация не загружена'} chevron onPress={() => navigation.navigate('Server')} />
      {config ? (
        <View style={styles.features}>
          {FEATURE_LABELS.map((feature) => (
            <Pill key={feature.key} label={feature.label} tone={config.features[feature.key] ? 'positive' : 'neutral'} />
          ))}
        </View>
      ) : null}

      <SectionLabel style={styles.section}>Выход</SectionLabel>
      <ListRow
        icon={LogOut}
        title="Выйти"
        onPress={async () => {
          const ok = await confirmAction({ title: 'Выйти из аккаунта?', confirmLabel: 'Выйти' });
          if (ok) await signOut();
        }}
      />
      <ListRow icon={Trash} title="Удалить аккаунт" subtitle="Вместе со всеми чатами, документами и задачами" destructive onPress={() => setDeleteOpen(true)} />

      <AppText variant="caption" tone="faint" center style={styles.version}>
        {APP_NAME} {Constants.expoConfig?.version ?? ''}
      </AppText>

      <Sheet visible={deleteOpen} onClose={() => setDeleteOpen(false)} title="Удалить аккаунт навсегда?">
        <View style={styles.sheet}>
          <AppText variant="small" tone="muted">
            Будут удалены все чаты, документы, файлы, память и задачи. Отменить это нельзя. Введите пароль для подтверждения.
          </AppText>
          <TextField value={password} onChangeText={setPassword} secureTextEntry placeholder="Пароль" accessibilityLabel="Пароль" autoComplete="current-password" />
          {deleteError ? <InlineError message={deleteError} /> : null}
          <Button label="Удалить аккаунт" variant="danger" onPress={() => void confirmDelete()} loading={deleting} disabled={!password} block />
        </View>
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  profile: { flexDirection: 'row', alignItems: 'center', gap: space.lg, paddingVertical: space.md },
  section: { paddingHorizontal: 0 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  gap: { marginTop: space.sm },
  figures: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    borderRadius: radius.card,
    borderWidth: StyleSheet.hairlineWidth * 2,
    padding: space.lg,
    rowGap: space.xl,
  },
  figure: { width: '33.33%', gap: 2, paddingRight: space.sm },
  figureValue: { fontSize: 32, lineHeight: 36 },
  features: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, paddingHorizontal: space.md, paddingTop: space.sm },
  version: { marginTop: space.xxxl },
  sheet: { gap: space.md, paddingHorizontal: space.md, paddingBottom: space.sm },
});
