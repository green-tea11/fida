import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { BookOpen, Folder, Pencil, Plus, SquarePen } from 'lucide-react-native';
import { errorMessage } from '../api/client';
import { api } from '../api/endpoints';
import type { Chat, Project } from '../api/types';
import { useResource } from '../hooks/useResource';
import { useAppData } from '../state/AppDataProvider';
import { useTheme } from '../theme/ThemeProvider';
import { radius, space } from '../theme/tokens';
import { countLabel, formatMoment } from '../lib/format';
import { confirmAction } from '../lib/dialogs';
import type { RootScreenProps } from '../navigation/types';
import {
  AppText,
  Button,
  EmptyState,
  IconButton,
  InlineError,
  ListRow,
  Screen,
  SectionLabel,
  SkeletonRows,
  TextField,
} from '../components/ui';

export function ProjectsScreen({ navigation }: RootScreenProps<'Projects'>) {
  const projects = useResource(() => api.projects.list());
  const list = projects.data ?? [];

  return (
    <Screen
      title="Проекты"
      refreshing={projects.refreshing}
      onRefresh={() => void projects.refresh()}
      headerRight={<IconButton icon={Plus} label="Новый проект" onPress={() => navigation.navigate('ProjectEditor')} />}
    >
      <AppText variant="small" tone="muted" style={styles.lead}>
        Проект собирает чаты, документы и инструкции по одной теме. Все чаты проекта видят его материалы.
      </AppText>
      {projects.loading ? <SkeletonRows count={3} /> : null}
      {projects.error ? <InlineError message={projects.error} onRetry={() => void projects.reload()} /> : null}
      {!projects.loading && !projects.error && !list.length ? (
        <EmptyState orb="connecting"
          title="Проектов пока нет"
          body="Например, «Диплом»: загрузите методичку и черновики, задайте инструкции — и спрашивайте в контексте."
          actionLabel="Создать проект"
          onAction={() => navigation.navigate('ProjectEditor')}
        />
      ) : null}
      {list.map((project) => (
        <ListRow
          key={project.id}
          icon={Folder}
          title={project.name}
          subtitle={[
            countLabel(project.chatCount, ['чат', 'чата', 'чатов']),
            countLabel(project.documentCount, ['документ', 'документа', 'документов']),
          ].join(' · ')}
          chevron
          onPress={() => navigation.navigate('Project', { projectId: project.id })}
        />
      ))}
    </Screen>
  );
}

export function ProjectScreen({ navigation, route }: RootScreenProps<'Project'>) {
  const { colors } = useTheme();
  const { projectId } = route.params;
  const resource = useResource(
    async () => {
      const [project, chats] = await Promise.all([api.projects.get(projectId), api.chats.list({ projectId })]);
      return { project, chats };
    },
    [projectId],
  );
  const project = resource.data?.project;
  const chats: Chat[] = resource.data?.chats ?? [];

  const openChat = (chatId?: string) =>
    navigation.popTo('Main', { screen: 'Chat', params: { chatId, projectId } });

  return (
    <Screen
      title={project?.name ?? 'Проект'}
      refreshing={resource.refreshing}
      onRefresh={() => void resource.refresh()}
      headerRight={
        project ? (
          <IconButton icon={Pencil} label="Изменить проект" onPress={() => navigation.navigate('ProjectEditor', { projectId })} />
        ) : null
      }
    >
      {resource.loading ? <SkeletonRows count={4} /> : null}
      {resource.error ? <InlineError message={resource.error} onRetry={() => void resource.reload()} /> : null}
      {project ? (
        <>
          {project.description ? (
            <AppText variant="body" tone="muted" style={styles.lead}>
              {project.description}
            </AppText>
          ) : null}
          <Button label="Новый чат в проекте" icon={SquarePen} onPress={() => openChat(undefined)} block />

          <View style={[styles.panel, { backgroundColor: colors.surface }]}>
            <AppText variant="label">Инструкции</AppText>
            <AppText variant="small" tone={project.instructions ? 'text' : 'muted'} numberOfLines={6}>
              {project.instructions || 'Не заданы. Например: «Отвечай кратко, ссылайся на методичку, пиши по ГОСТ».'}
            </AppText>
          </View>

          <ListRow
            icon={BookOpen}
            title="Документы проекта"
            meta={String(project.documentCount)}
            chevron
            onPress={() => navigation.navigate('Library', { projectId })}
          />

          <SectionLabel>Чаты</SectionLabel>
          {!chats.length ? (
            <AppText variant="small" tone="muted" style={styles.hint}>
              В этом проекте ещё нет разговоров.
            </AppText>
          ) : null}
          {chats.map((chat) => (
            <ListRow
              key={chat.id}
              title={chat.title || 'Новый чат'}
              subtitle={chat.preview || formatMoment(chat.updatedAt)}
              onPress={() => openChat(chat.id)}
            />
          ))}
        </>
      ) : null}
    </Screen>
  );
}

export function ProjectEditorScreen({ navigation, route }: RootScreenProps<'ProjectEditor'>) {
  const projectId = route.params?.projectId;
  const { refreshProjects } = useAppData();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [instructions, setInstructions] = useState('');
  const [loading, setLoading] = useState(Boolean(projectId));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!projectId) return;
    api.projects
      .get(projectId)
      .then((project: Project) => {
        setName(project.name);
        setDescription(project.description);
        setInstructions(project.instructions);
      })
      .catch((err: unknown) => setError(errorMessage(err)))
      .finally(() => setLoading(false));
  }, [projectId]);

  const save = async () => {
    if (!name.trim()) {
      setError('Дайте проекту название');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const body = { name: name.trim(), description: description.trim(), instructions: instructions.trim() };
      const saved = projectId ? await api.projects.update(projectId, body) : await api.projects.create(body);
      void refreshProjects();
      if (projectId) navigation.goBack();
      else navigation.replace('Project', { projectId: saved.id });
    } catch (err) {
      setError(errorMessage(err));
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!projectId) return;
    const ok = await confirmAction({
      title: 'Удалить проект?',
      message: 'Чаты и документы проекта останутся, но перестанут быть связаны с ним.',
      confirmLabel: 'Удалить',
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.projects.remove(projectId);
      void refreshProjects();
      // назад к списку: закрываются и редактор, и экран удалённого проекта (navigate в React Navigation 7 их бы оставил)
      navigation.popTo('Projects');
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <Screen title={projectId ? 'Изменить проект' : 'Новый проект'} nav="close">
      {loading ? (
        <SkeletonRows count={3} />
      ) : (
        <View style={styles.form}>
          <TextField label="Название" value={name} onChangeText={setName} maxLength={80} autoFocus={!projectId} />
          <TextField
            label="Описание"
            value={description}
            onChangeText={setDescription}
            maxLength={300}
            placeholder="О чём этот проект"
          />
          <TextField
            label="Инструкции для ассистента"
            value={instructions}
            onChangeText={setInstructions}
            multiline
            lines={6}
            maxLength={4000}
            placeholder="Как отвечать в этом проекте: тон, формат, на что опираться"
            hint="Добавляются к каждому разговору в проекте"
          />
          {error ? <InlineError message={error} /> : null}
          <Button label={projectId ? 'Сохранить' : 'Создать проект'} onPress={() => void save()} loading={saving} block />
          {projectId ? <Button label="Удалить проект" variant="danger" onPress={() => void remove()} block /> : null}
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  lead: { marginBottom: space.lg },
  panel: { borderRadius: radius.card, padding: space.lg, gap: space.sm, marginVertical: space.lg },
  hint: { paddingHorizontal: space.md },
  form: { gap: space.lg, paddingTop: space.md },
});
