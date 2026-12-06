import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Pencil, Pin, PinOff, Trash } from 'lucide-react-native';
import { errorMessage } from '../api/client';
import { api } from '../api/endpoints';
import type { Chat } from '../api/types';
import { useAppData } from '../state/AppDataProvider';
import { space } from '../theme/tokens';
import { confirmAction } from '../lib/dialogs';
import { Button, InlineError, ListRow, Sheet, TextField } from '../components/ui';

/** Действия с чатом: переименовать, закрепить, удалить. Открывается долгим нажатием или из шапки. */
export function ChatActionsSheet({
  chat,
  onClose,
  onDeleted,
}: {
  chat: Chat | null;
  onClose: () => void;
  onDeleted?: (chatId: string) => void;
}) {
  const { patchChat, dropChat } = useAppData();
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setRenaming(false);
    setError(null);
    setTitle(chat?.title ?? '');
  }, [chat]);

  if (!chat) return <Sheet visible={false} onClose={onClose}>{null}</Sheet>;

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const saveTitle = () =>
    run(async () => {
      const next = title.trim() || 'Новый чат';
      const updated = await api.chats.update(chat.id, { title: next });
      patchChat(chat.id, { title: updated.title });
    });

  const togglePin = () =>
    run(async () => {
      const updated = await api.chats.update(chat.id, { pinned: !chat.pinned });
      patchChat(chat.id, { pinned: updated.pinned });
    });

  const remove = async () => {
    const ok = await confirmAction({
      title: 'Удалить чат?',
      message: `«${chat.title || 'Новый чат'}» и все его сообщения будут удалены без возможности восстановления.`,
      confirmLabel: 'Удалить',
      destructive: true,
    });
    if (!ok) return;
    await run(async () => {
      await api.chats.remove(chat.id);
      dropChat(chat.id);
      onDeleted?.(chat.id);
    });
  };

  return (
    <Sheet visible onClose={onClose} title={renaming ? 'Новое название' : chat.title || 'Новый чат'}>
      {renaming ? (
        <View style={styles.rename}>
          <TextField
            value={title}
            onChangeText={setTitle}
            autoFocus
            maxLength={120}
            returnKeyType="done"
            onSubmitEditing={() => void saveTitle()}
            accessibilityLabel="Название чата"
          />
          <Button label="Сохранить" onPress={() => void saveTitle()} loading={busy} />
        </View>
      ) : (
        <>
          <ListRow icon={Pencil} title="Переименовать" onPress={() => setRenaming(true)} disabled={busy} />
          <ListRow
            icon={chat.pinned ? PinOff : Pin}
            title={chat.pinned ? 'Открепить' : 'Закрепить'}
            onPress={() => void togglePin()}
            disabled={busy}
          />
          <ListRow icon={Trash} title="Удалить" destructive onPress={() => void remove()} disabled={busy} />
        </>
      )}
      {error ? <InlineError message={error} style={styles.error} /> : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  rename: { gap: space.md, paddingHorizontal: space.md, paddingBottom: space.sm },
  error: { marginHorizontal: space.md, marginTop: space.sm },
});
