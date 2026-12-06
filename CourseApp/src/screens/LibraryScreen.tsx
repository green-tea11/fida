import React, { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { FileText, Search, Trash, Upload } from 'lucide-react-native';
import { errorMessage } from '../api/client';
import { api } from '../api/endpoints';
import type { DocumentItem, SearchResult } from '../api/types';
import { useResource } from '../hooks/useResource';
import { useAppData } from '../state/AppDataProvider';
import { useTheme } from '../theme/ThemeProvider';
import { fonts, radius, space } from '../theme/tokens';
import { countLabel, formatSize, plural } from '../lib/format';
import { confirmAction } from '../lib/dialogs';
import type { RootScreenProps } from '../navigation/types';
import {
  AppText,
  Button,
  EmptyState,
  IconButton,
  InlineError,
  ListRow,
  Pill,
  Screen,
  SectionLabel,
  SkeletonRows,
  TextField,
} from '../components/ui';

const POLL_MS = 2500;
const DOCUMENT_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
  'text/markdown',
  'text/csv',
  'text/html',
  'application/json',
];

function statusPill(doc: DocumentItem) {
  if (doc.status === 'processing') return <Pill label="Обрабатывается" tone="warning" />;
  if (doc.status === 'error') return <Pill label="Ошибка" tone="negative" />;
  return null;
}

export function LibraryScreen({ navigation, route }: RootScreenProps<'Library'>) {
  const { colors } = useTheme();
  const projectId = route.params?.projectId;
  const { projects, refreshStats } = useAppData();
  const project = projects.find((p) => p.id === projectId);
  const docs = useResource(() => api.documents.list(projectId), [projectId]);
  const [uploading, setUploading] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<SearchResult[] | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);

  const setDocs = docs.setData;
  const list = docs.data ?? [];
  const empty = !docs.loading && !docs.error && list.length === 0;
  const processing = list.some((d) => d.status === 'processing');
  const totalChunks = list.reduce((sum, d) => sum + d.chunkCount, 0);

  // Пока документы разбираются на фрагменты и индексируются — обновляем список
  useEffect(() => {
    if (!processing) return;
    const timer = setInterval(() => {
      api.documents
        .list(projectId)
        .then((next) => {
          setDocs(() => next);
          if (!next.some((d) => d.status === 'processing')) void refreshStats();
        })
        .catch(() => undefined);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [processing, projectId, setDocs, refreshStats]);

  const upload = async () => {
    setUploadError(null);
    const picked = await DocumentPicker.getDocumentAsync({ type: DOCUMENT_TYPES, multiple: true, copyToCacheDirectory: true });
    if (picked.canceled) return;
    setUploading(picked.assets.length);
    const failures: string[] = [];
    for (const asset of picked.assets) {
      try {
        const doc = await api.documents.upload(
          { uri: asset.uri, name: asset.name, mimeType: asset.mimeType ?? 'application/octet-stream', file: asset.file ?? null },
          projectId,
        );
        docs.setData((prev) => [doc, ...(prev ?? [])]);
      } catch (error) {
        failures.push(`${asset.name}: ${errorMessage(error)}`);
      } finally {
        setUploading((n) => n - 1);
      }
    }
    if (failures.length) setUploadError(failures.join('\n'));
  };

  const remove = async (doc: DocumentItem) => {
    const ok = await confirmAction({
      title: 'Удалить документ?',
      message: `«${doc.name}» и все его фрагменты исчезнут из памяти ассистента.`,
      confirmLabel: 'Удалить',
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.documents.remove(doc.id);
      docs.setData((prev) => (prev ?? []).filter((d) => d.id !== doc.id));
      void refreshStats();
    } catch (error) {
      setUploadError(errorMessage(error));
    }
  };

  const search = async () => {
    const q = query.trim();
    if (!q) return;
    setSearching(true);
    setSearchError(null);
    try {
      const response = await api.documents.search({ query: q, projectId, limit: 5 });
      setResults(response.results);
    } catch (error) {
      setSearchError(errorMessage(error));
    } finally {
      setSearching(false);
    }
  };

  return (
    <Screen
      title={project ? `Документы · ${project.name}` : 'Библиотека'}
      refreshing={docs.refreshing}
      onRefresh={() => void docs.refresh()}
      headerRight={<IconButton icon={Upload} label="Загрузить документы" onPress={() => void upload()} />}
    >
      {list.length ? (
        <View style={[styles.summary, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <AppText style={styles.figure}>{list.length.toLocaleString('ru-RU')}</AppText>
          <AppText variant="small" tone="muted">
            {plural(list.length, ['документ', 'документа', 'документов'])} ·{' '}
            {countLabel(totalChunks, ['фрагмент', 'фрагмента', 'фрагментов'])} в памяти. Ассистент ищет по ним сразу двумя
            способами — по словам и по смыслу — и называет источник.
          </AppText>
        </View>
      ) : null}

      {empty ? (
        <EmptyState orb="searching"
          title="Библиотека пуста"
          body="Загрузите конспекты, методички, статьи. Ассистент будет искать в них по словам и по смыслу и в любом чате покажет, из какого файла взят ответ."
        />
      ) : null}

      <Button
        label={uploading ? `Загружаю: ${uploading}` : 'Загрузить документы'}
        icon={Upload}
        variant="secondary"
        onPress={() => void upload()}
        loading={uploading > 0}
        block
      />
      <AppText variant="meta" tone="muted" style={styles.formats}>
        PDF, DOCX, TXT, Markdown, CSV, HTML — до 25 МБ каждый
      </AppText>
      {uploadError ? <InlineError message={uploadError} style={styles.block} /> : null}

      {/* Проверять поиск имеет смысл, только когда есть по чему искать */}
      {list.length ? (
        <>
          <SectionLabel>Проверить поиск</SectionLabel>
          <View style={styles.searchRow}>
            <View style={styles.flex}>
              <TextField
                value={query}
                onChangeText={setQuery}
                placeholder="Например: сроки сдачи курсовой"
                returnKeyType="search"
                onSubmitEditing={() => void search()}
                accessibilityLabel="Запрос к базе знаний"
              />
            </View>
            <IconButton icon={Search} label="Найти" variant="filled" size={50} onPress={() => void search()} disabled={!query.trim()} />
          </View>
        </>
      ) : null}
      {searching ? <ActivityIndicator color={colors.muted} style={styles.block} /> : null}
      {searchError ? <InlineError message={searchError} style={styles.block} /> : null}
      {results && !searching ? (
        <View style={styles.results}>
          {!results.length ? (
            <AppText variant="small" tone="muted">
              Ничего не нашлось. Попробуйте другие слова.
            </AppText>
          ) : null}
          {results.map((result, index) => (
            <View key={`${result.documentId}-${result.chunkIndex}`} style={[styles.result, { borderColor: colors.border }]}>
              <View style={styles.resultHead}>
                <AppText variant="label" numberOfLines={1} style={styles.flex}>
                  {index + 1}. {result.documentName}
                </AppText>
                <AppText variant="caption" tone="muted">
                  фрагмент {result.chunkIndex + 1} · {result.score.toFixed(3)}
                </AppText>
              </View>
              <AppText variant="small" numberOfLines={5}>
                {result.text}
              </AppText>
            </View>
          ))}
        </View>
      ) : null}

      {empty ? null : <SectionLabel>Документы</SectionLabel>}
      {docs.loading ? <SkeletonRows count={4} /> : null}
      {docs.error ? <InlineError message={docs.error} onRetry={() => void docs.reload()} /> : null}
      {list.map((doc) => (
        <ListRow
          key={doc.id}
          icon={FileText}
          title={doc.name}
          subtitle={
            doc.status === 'error'
              ? doc.error ?? 'Не удалось обработать'
              : `${formatSize(doc.size)} · ${countLabel(doc.chunkCount, ['фрагмент', 'фрагмента', 'фрагментов'])}`
          }
          right={
            <View style={styles.rowRight}>
              {statusPill(doc)}
              <IconButton icon={Trash} label={`Удалить ${doc.name}`} size={34} iconSize={17} color="muted" onPress={() => void remove(doc)} />
            </View>
          }
          onLongPress={() => void remove(doc)}
        />
      ))}
      {projectId ? null : (
        <Button label="Документы по проектам" variant="ghost" onPress={() => navigation.navigate('Projects')} style={styles.block} />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  summary: {
    borderRadius: radius.card,
    borderWidth: StyleSheet.hairlineWidth * 2,
    padding: space.xl,
    gap: space.xs,
    marginBottom: space.lg,
  },
  figure: { fontFamily: fonts.medium, fontSize: 44, lineHeight: 48, letterSpacing: -1.6 },
  formats: { textAlign: 'center', marginTop: space.sm },
  block: { marginTop: space.md },
  searchRow: { flexDirection: 'row', gap: space.sm, alignItems: 'center' },
  results: { gap: space.sm, marginTop: space.md },
  result: { borderWidth: 1, borderRadius: radius.row, padding: space.md, gap: space.xs },
  resultHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  rowRight: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
});
