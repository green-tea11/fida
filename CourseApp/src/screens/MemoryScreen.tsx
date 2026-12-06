import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Trash } from 'lucide-react-native';
import { errorMessage } from '../api/client';
import { api } from '../api/endpoints';
import { useResource } from '../hooks/useResource';
import { useAppData } from '../state/AppDataProvider';
import { useTheme } from '../theme/ThemeProvider';
import { space } from '../theme/tokens';
import { formatDay } from '../lib/format';
import { confirmAction } from '../lib/dialogs';
import type { RootScreenProps } from '../navigation/types';
import { AppText, Button, EmptyState, IconButton, InlineError, Screen, SkeletonRows, TextField } from '../components/ui';

/** Долговременная память: факты о пользователе, которые ассистент учитывает в каждом чате. */
export function MemoryScreen({ navigation }: RootScreenProps<'Memory'>) {
  const { colors } = useTheme();
  const { refreshStats } = useAppData();
  const memories = useResource(() => api.memories.list());
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = memories.data ?? [];

  const add = async () => {
    const value = text.trim();
    if (!value) return;
    setSaving(true);
    setError(null);
    try {
      const memory = await api.memories.create(value);
      memories.setData((prev) => [memory, ...(prev ?? [])]);
      setText('');
      void refreshStats();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string, value: string) => {
    const ok = await confirmAction({ title: 'Забыть этот факт?', message: value, confirmLabel: 'Забыть', destructive: true });
    if (!ok) return;
    try {
      await api.memories.remove(id);
      memories.setData((prev) => (prev ?? []).filter((m) => m.id !== id));
      void refreshStats();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <Screen title="Память" refreshing={memories.refreshing} onRefresh={() => void memories.refresh()}>
      <AppText variant="small" tone="muted" style={styles.lead}>
        Ассистент сам запоминает важное из разговоров — имя, учёбу, предпочтения — и учитывает это в каждом новом чате.
        Здесь можно добавить факт вручную или попросить забыть.
      </AppText>
      <View style={styles.add}>
        <TextField
          value={text}
          onChangeText={setText}
          placeholder="Например: пишу диплом по мобильной разработке"
          maxLength={500}
          returnKeyType="done"
          onSubmitEditing={() => void add()}
          accessibilityLabel="Новый факт"
        />
        <Button label="Запомнить" variant="secondary" onPress={() => void add()} loading={saving} disabled={!text.trim()} />
      </View>
      {error ? <InlineError message={error} style={styles.lead} /> : null}
      {memories.loading ? <SkeletonRows count={4} /> : null}
      {memories.error ? <InlineError message={memories.error} onRetry={() => void memories.reload()} /> : null}
      {!memories.loading && !memories.error && !list.length ? (
        <EmptyState orb="weaving" title="Пока ничего не запомнено" body="Расскажите о себе в любом чате — например, «запомни, что я учусь в ЦАТЭК»." />
      ) : null}
      {list.map((memory) => (
        <View key={memory.id} style={[styles.item, { borderBottomColor: colors.border }]}>
          <View style={styles.body}>
            <AppText variant="body">{memory.text}</AppText>
            <AppText
              variant="meta"
              tone="muted"
              onPress={
                memory.sourceChatId
                  ? () => navigation.popTo('Main', { screen: 'Chat', params: { chatId: memory.sourceChatId ?? undefined } })
                  : undefined
              }
            >
              {formatDay(memory.createdAt)}
              {memory.sourceChatId ? ' · из разговора' : ' · добавлено вручную'}
            </AppText>
          </View>
          <IconButton icon={Trash} label="Забыть" size={34} iconSize={17} color="muted" onPress={() => void remove(memory.id, memory.text)} />
        </View>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  lead: { marginBottom: space.lg },
  add: { gap: space.sm, marginBottom: space.lg },
  item: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
    paddingVertical: space.md,
    borderBottomWidth: StyleSheet.hairlineWidth * 2,
  },
  body: { flex: 1, gap: 2 },
});
