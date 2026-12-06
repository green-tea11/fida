import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { detectServerUrl, errorMessage, normalizeServerUrl } from '../../api/client';
import { api } from '../../api/endpoints';
import { useAuth } from '../../state/AuthProvider';
import { space } from '../../theme/tokens';
import { DEFAULT_SERVER_PORT } from '../../config/app';
import type { RootScreenProps } from '../../navigation/types';
import { AppText, Button, InlineError, Pill, Screen, TextField } from '../../components/ui';

type Check = { state: 'idle' } | { state: 'checking' } | { state: 'ok'; detail: string } | { state: 'error'; message: string };

const PROVIDER_LABELS: Record<string, string> = {
  openrouter: 'OpenRouter',
  openai: 'OpenAI',
  ollama: 'локальные модели Ollama',
};

/** Адрес сервера: по умолчанию — компьютер, на котором запущен Expo, порт 8787. */
export function ServerScreen({ navigation }: RootScreenProps<'Server'>) {
  const { serverUrl, changeServer, retry, status } = useAuth();
  const [value, setValue] = useState(serverUrl);
  const [check, setCheck] = useState<Check>({ state: 'idle' });
  const [saving, setSaving] = useState(false);

  const test = async () => {
    const url = normalizeServerUrl(value);
    if (!url) return;
    setCheck({ state: 'checking' });
    try {
      const health = await api.health(url);
      const provider = health.provider ? (PROVIDER_LABELS[health.provider] ?? health.provider) : null;
      setCheck({ state: 'ok', detail: `Сервер отвечает${provider ? `, модели: ${provider}` : ''}` });
    } catch (error) {
      setCheck({ state: 'error', message: errorMessage(error) });
    }
  };

  const save = async (url: string | null) => {
    setSaving(true);
    await changeServer(url);
    setSaving(false);
    if (status === 'unreachable' || status === 'signedIn') await retry();
    else navigation.goBack();
  };

  return (
    <Screen title="Сервер">
      <View style={styles.column}>
        <AppText variant="small" tone="muted">
          Приложение хранит чаты и документы на вашем сервере. Запустите его на компьютере (server/start.bat) и
          подключитесь к той же сети Wi-Fi. Порт по умолчанию — {DEFAULT_SERVER_PORT}.
        </AppText>
        <TextField
          label="Адрес"
          value={value}
          onChangeText={(text) => {
            setValue(text);
            setCheck({ state: 'idle' });
          }}
          placeholder={`192.168.1.10:${DEFAULT_SERVER_PORT}`}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          hint={`Определён автоматически: ${detectServerUrl()}`}
        />
        {check.state === 'ok' ? <Pill label={check.detail} tone="positive" /> : null}
        {check.state === 'error' ? <InlineError message={check.message} /> : null}
        <View style={styles.row}>
          <Button
            label="Проверить"
            variant="secondary"
            onPress={() => void test()}
            loading={check.state === 'checking'}
            style={styles.flex}
          />
          <Button label="Сохранить" onPress={() => void save(value)} loading={saving} style={styles.flex} />
        </View>
        <Button label="Определять автоматически" variant="ghost" onPress={() => void save(null)} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  column: { gap: space.lg, paddingTop: space.md },
  row: { flexDirection: 'row', gap: space.sm },
  flex: { flex: 1 },
});
