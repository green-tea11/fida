import React, { useEffect, useMemo, useState } from 'react';
import { Platform, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { DrawerContentComponentProps } from '@react-navigation/drawer';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BookOpen, CalendarClock, Folder, NotebookPen, Search, Settings, SquarePen, X } from 'lucide-react-native';
import { api } from '../api/endpoints';
import type { Chat } from '../api/types';
import { useAuth } from '../state/AuthProvider';
import { useAppData } from '../state/AppDataProvider';
import { useTheme } from '../theme/ThemeProvider';
import { fonts, radius, space } from '../theme/tokens';
import { DATE_GROUP_LABEL, DATE_GROUP_ORDER, dateGroup, DateGroup } from '../lib/format';
import { AppText, Avatar, Icon, IconButton, InlineError, ListRow, SectionLabel, SkeletonRows, Wordmark } from '../components/ui';
import { ChatActionsSheet } from './ChatActionsSheet';

const SEARCH_DEBOUNCE_MS = 300;

function groupChats(chats: Chat[]): { key: string; label: string; items: Chat[] }[] {
  const pinned = chats.filter((c) => c.pinned);
  const rest = chats.filter((c) => !c.pinned);
  const buckets = new Map<DateGroup, Chat[]>();
  for (const chat of rest) {
    const group = dateGroup(chat.updatedAt);
    buckets.set(group, [...(buckets.get(group) ?? []), chat]);
  }
  const sections = DATE_GROUP_ORDER.flatMap((group) => {
    const items = buckets.get(group);
    return items?.length ? [{ key: group, label: DATE_GROUP_LABEL[group], items }] : [];
  });
  return pinned.length ? [{ key: 'pinned', label: 'Закреплённые', items: pinned }, ...sections] : sections;
}

/** Боковое меню: поиск, новый чат, разделы и история, сгруппированная по датам. */
export function Sidebar({ navigation, state }: DrawerContentComponentProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const { chats, chatsLoaded, chatsError, refreshChats, stats } = useAppData();
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<Chat[] | null>(null);
  const [actionsFor, setActionsFor] = useState<Chat | null>(null);

  const current = state.routes[state.index]?.params as { chatId?: string } | undefined;
  const currentId = current?.chatId;

  // Поиск идёт по сообщениям на сервере, а не только по заголовкам
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setFound(null);
      return;
    }
    const timer = setTimeout(() => {
      api.chats
        .list({ q, limit: 50 })
        .then(setFound)
        .catch(() => setFound([]));
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query]);

  const visible = useMemo(() => chats.filter((c) => c.kind === 'chat' && !c.projectId), [chats]);
  const sections = useMemo(() => groupChats(visible), [visible]);

  const go = (screen: 'Projects' | 'Library' | 'Tasks' | 'Memory' | 'Settings') => {
    navigation.closeDrawer();
    navigation.getParent()?.navigate(screen);
  };

  const openChat = (chat: Chat) => {
    navigation.navigate('Chat', { chatId: chat.id, projectId: chat.projectId ?? undefined });
    navigation.closeDrawer();
  };

  const newChat = () => {
    navigation.navigate('Chat', { chatId: undefined, projectId: undefined });
    navigation.closeDrawer();
  };

  const renderChat = (chat: Chat) => (
    <ListRow
      key={chat.id}
      title={chat.title || 'Новый чат'}
      dense
      selected={chat.id === currentId}
      onPress={() => openChat(chat)}
      onLongPress={() => setActionsFor(chat)}
      right={chat.unread ? <View style={[styles.dot, { backgroundColor: colors.accent }]} /> : undefined}
    />
  );

  return (
    <View style={[styles.root, { backgroundColor: colors.surface, paddingTop: insets.top + space.sm }]}>
      <View style={styles.top}>
        <Wordmark size={19} />
        <IconButton icon={SquarePen} label="Новый чат" onPress={newChat} />
      </View>

      <View style={[styles.search, { backgroundColor: colors.sunken }]}>
        <Icon icon={Search} size={17} color="muted" />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Поиск по чатам"
          placeholderTextColor={colors.faint}
          accessibilityLabel="Поиск по чатам"
          returnKeyType="search"
          style={[
            styles.searchInput,
            { color: colors.text },
            Platform.OS === 'web' && ({ outlineStyle: 'none' } as object),
          ]}
        />
        {query ? <IconButton icon={X} label="Очистить поиск" size={28} iconSize={15} onPress={() => setQuery('')} /> : null}
      </View>

      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        {found ? (
          <>
            <SectionLabel>{found.length ? 'Найдено' : 'Ничего не найдено'}</SectionLabel>
            {found.map((chat) => (
              <ListRow
                key={chat.id}
                title={chat.title || 'Новый чат'}
                subtitle={chat.preview}
                dense
                onPress={() => {
                  setQuery('');
                  openChat(chat);
                }}
              />
            ))}
          </>
        ) : (
          <>
            <View style={styles.nav}>
              <ListRow icon={Folder} title="Проекты" dense onPress={() => go('Projects')} />
              <ListRow
                icon={BookOpen}
                title="Библиотека"
                meta={stats?.documents ? String(stats.documents) : undefined}
                dense
                onPress={() => go('Library')}
              />
              <ListRow
                icon={CalendarClock}
                title="Задачи"
                dense
                onPress={() => go('Tasks')}
                right={
                  stats?.unreadTaskRuns ? (
                    <View style={[styles.badge, { backgroundColor: colors.accent }]}>
                      <AppText variant="caption" style={{ color: colors.onAccent }}>
                        {stats.unreadTaskRuns}
                      </AppText>
                    </View>
                  ) : undefined
                }
              />
              <ListRow icon={NotebookPen} title="Память" dense onPress={() => go('Memory')} />
            </View>

            {!chatsLoaded ? <SkeletonRows count={6} /> : null}
            {chatsError && !chats.length ? (
              <InlineError message={chatsError} onRetry={() => void refreshChats()} style={styles.error} />
            ) : null}
            {chatsLoaded && !visible.length && !chatsError ? (
              <AppText variant="meta" tone="muted" style={styles.hint}>
                Здесь появятся ваши разговоры. Удерживайте чат, чтобы переименовать, закрепить или удалить его.
              </AppText>
            ) : null}
            {sections.map((section) => (
              <View key={section.key}>
                <SectionLabel>{section.label}</SectionLabel>
                {section.items.map(renderChat)}
              </View>
            ))}
          </>
        )}
      </ScrollView>

      <View style={[styles.footer, { borderTopColor: colors.border, paddingBottom: Math.max(insets.bottom, space.sm) }]}>
        <ListRow
          title={user?.name ?? ''}
          subtitle={user?.email}
          leading={<Avatar name={user?.name ?? ''} size={30} />}
          dense
          onPress={() => go('Settings')}
          right={<Icon icon={Settings} size={18} color="muted" />}
          accessibilityLabel="Настройки и аккаунт"
        />
      </View>

      <ChatActionsSheet
        chat={actionsFor}
        onClose={() => setActionsFor(null)}
        onDeleted={(id) => {
          if (id === currentId) navigation.navigate('Chat', { chatId: undefined });
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: space.lg,
    paddingRight: space.sm,
    height: 48,
  },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    marginHorizontal: space.md,
    marginTop: space.sm,
    paddingLeft: space.md,
    paddingRight: space.xs,
    height: 40,
    borderRadius: radius.pill,
  },
  searchInput: { flex: 1, fontFamily: fonts.regular, fontSize: 15, paddingVertical: 0 },
  scroll: { flex: 1 },
  scrollContent: { paddingHorizontal: space.sm, paddingTop: space.sm, paddingBottom: space.xl },
  nav: { gap: 2 },
  hint: { paddingHorizontal: space.md, paddingTop: space.xl },
  error: { marginTop: space.lg },
  dot: { width: 8, height: 8, borderRadius: 4 },
  badge: { minWidth: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  footer: { borderTopWidth: StyleSheet.hairlineWidth * 2, paddingHorizontal: space.sm, paddingTop: space.sm },
});
