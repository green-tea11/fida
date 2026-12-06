import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { MessageSquare, Pencil, Play, Plus } from 'lucide-react-native';
import { errorMessage } from '../api/client';
import { api } from '../api/endpoints';
import type { Task, TaskRun } from '../api/types';
import { useResource } from '../hooks/useResource';
import { useAppData } from '../state/AppDataProvider';
import { useTheme } from '../theme/ThemeProvider';
import { radius, space } from '../theme/tokens';
import { formatMoment } from '../lib/format';
import type { RootScreenProps } from '../navigation/types';
import {
  AppText,
  Button,
  EmptyState,
  IconButton,
  InlineError,
  ListRow,
  Pill,
  PillTone,
  Screen,
  SectionLabel,
  SkeletonRows,
  Toggle,
} from '../components/ui';
import { MarkdownText } from '../components/chat/MarkdownText';

const RUN_POLL_MS = 3000;

const STATUS: Record<NonNullable<Task['lastStatus']>, { label: string; tone: PillTone }> = {
  success: { label: 'Выполнена', tone: 'positive' },
  error: { label: 'Ошибка', tone: 'negative' },
  running: { label: 'Выполняется', tone: 'warning' },
};

export function TasksScreen({ navigation }: RootScreenProps<'Tasks'>) {
  const tasks = useResource(() => api.tasks.list());
  const [toggleError, setToggleError] = useState<string | null>(null);
  const list = tasks.data ?? [];

  const toggle = async (task: Task, enabled: boolean) => {
    tasks.setData((prev) => (prev ?? []).map((t) => (t.id === task.id ? { ...t, enabled } : t)));
    try {
      const updated = await api.tasks.update(task.id, { enabled });
      tasks.setData((prev) => (prev ?? []).map((t) => (t.id === task.id ? updated : t)));
    } catch (error) {
      tasks.setData((prev) => (prev ?? []).map((t) => (t.id === task.id ? task : t)));
      setToggleError(errorMessage(error));
    }
  };

  return (
    <Screen
      title="Задачи"
      refreshing={tasks.refreshing}
      onRefresh={() => void tasks.refresh()}
      headerRight={<IconButton icon={Plus} label="Новая задача" onPress={() => navigation.navigate('TaskEditor')} />}
    >
      <AppText variant="small" tone="muted" style={styles.lead}>
        Агент выполняет задачи сам, по расписанию: ищет в интернете, читает ваши документы и пишет результат в чат задачи.
      </AppText>
      {toggleError ? <InlineError message={toggleError} style={styles.lead} /> : null}
      {tasks.loading ? <SkeletonRows count={3} /> : null}
      {tasks.error ? <InlineError message={tasks.error} onRetry={() => void tasks.reload()} /> : null}
      {!tasks.loading && !tasks.error && !list.length ? (
        <EmptyState orb="working"
          title="Задач пока нет"
          body="Например: «Каждое утро в 8:00 — сводка новостей об ИИ» или «По пятницам — напомни, что осталось по диплому». Задачу можно создать и просто попросив в чате."
          actionLabel="Создать задачу"
          onAction={() => navigation.navigate('TaskEditor')}
        />
      ) : null}
      {list.map((task) => (
        <ListRow
          key={task.id}
          title={task.title}
          subtitle={
            task.enabled
              ? `${task.scheduleLabel}${task.nextRunAt ? ` · далее ${formatMoment(task.nextRunAt)}` : ''}`
              : `${task.scheduleLabel} · на паузе`
          }
          subtitleLines={2}
          onPress={() => navigation.navigate('Task', { taskId: task.id })}
          right={
            <View style={styles.right}>
              {task.unreadRuns ? <Pill label={`Новое: ${task.unreadRuns}`} tone="positive" /> : null}
              <Toggle value={task.enabled} label={`Задача «${task.title}» включена`} onChange={(next) => void toggle(task, next)} />
            </View>
          }
        />
      ))}
    </Screen>
  );
}

export function TaskScreen({ navigation, route }: RootScreenProps<'Task'>) {
  const { colors } = useTheme();
  const { taskId } = route.params;
  const { refreshStats } = useAppData();
  const resource = useResource(() => api.tasks.get(taskId), [taskId]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const setResource = resource.setData;
  const task = resource.data?.task;
  const runs: TaskRun[] = resource.data?.runs ?? [];
  const active = runs.some((run) => run.status === 'running');

  useEffect(() => {
    if (!task?.unreadRuns) return;
    api.tasks
      .markRead(taskId)
      .then(() => void refreshStats())
      .catch(() => undefined);
  }, [task?.unreadRuns, taskId, refreshStats]);

  // Пока задача выполняется — обновляем историю запусков
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      api.tasks
        .get(taskId)
        .then((next) => setResource(() => next))
        .catch(() => undefined);
    }, RUN_POLL_MS);
    return () => clearInterval(timer);
  }, [active, taskId, setResource]);

  const runNow = async () => {
    setRunning(true);
    setError(null);
    try {
      const run = await api.tasks.run(taskId);
      setResource((prev) => (prev ? { ...prev, runs: [run, ...prev.runs] } : prev));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setRunning(false);
    }
  };

  return (
    <Screen
      title={task?.title ?? 'Задача'}
      refreshing={resource.refreshing}
      onRefresh={() => void resource.refresh()}
      headerRight={
        task ? <IconButton icon={Pencil} label="Изменить задачу" onPress={() => navigation.navigate('TaskEditor', { taskId })} /> : null
      }
    >
      {resource.loading ? <SkeletonRows count={4} /> : null}
      {resource.error ? <InlineError message={resource.error} onRetry={() => void resource.reload()} /> : null}
      {task ? (
        <>
          <View style={[styles.panel, { backgroundColor: colors.surface }]}>
            <AppText variant="label">{task.enabled ? task.scheduleLabel : `${task.scheduleLabel} · на паузе`}</AppText>
            <AppText variant="meta" tone="muted">
              {task.nextRunAt && task.enabled ? `Следующий запуск ${formatMoment(task.nextRunAt)}` : 'Не запланирована'}
              {task.webSearch ? ' · с поиском в интернете' : ''} · {task.timezone}
            </AppText>
            <AppText variant="small" style={styles.prompt}>
              {task.prompt}
            </AppText>
          </View>
          <View style={styles.actions}>
            <Button label="Запустить сейчас" icon={Play} onPress={() => void runNow()} loading={running} disabled={active} style={styles.flex} />
            <Button
              label="Чат задачи"
              icon={MessageSquare}
              variant="secondary"
              onPress={() => navigation.popTo('Main', { screen: 'Chat', params: { chatId: task.chatId } })}
              style={styles.flex}
            />
          </View>
          {error ? <InlineError message={error} style={styles.gap} /> : null}

          <SectionLabel>Запуски</SectionLabel>
          {!runs.length ? (
            <AppText variant="small" tone="muted" style={styles.hint}>
              Задача ещё не запускалась.
            </AppText>
          ) : null}
          {runs.map((run) => (
            <View key={run.id} style={[styles.run, { borderBottomColor: colors.border }]}>
              <View style={styles.runHead}>
                <Pill label={STATUS[run.status].label} tone={STATUS[run.status].tone} />
                <AppText variant="meta" tone="muted">
                  {formatMoment(run.startedAt)}
                </AppText>
              </View>
              {run.status === 'error' ? (
                <AppText variant="small" tone="negative">
                  {run.error ?? 'Неизвестная ошибка'}
                </AppText>
              ) : run.output ? (
                <View style={styles.output}>
                  <MarkdownText>{run.output.length > 1200 ? `${run.output.slice(0, 1200)}…` : run.output}</MarkdownText>
                </View>
              ) : null}
            </View>
          ))}
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  lead: { marginBottom: space.lg },
  right: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  panel: { borderRadius: radius.card, padding: space.lg, gap: space.xs },
  prompt: { marginTop: space.sm },
  actions: { flexDirection: 'row', gap: space.sm, marginTop: space.lg },
  flex: { flex: 1 },
  gap: { marginTop: space.md },
  hint: { paddingHorizontal: space.md },
  run: { paddingVertical: space.md, paddingHorizontal: space.xs, gap: space.sm, borderBottomWidth: StyleSheet.hairlineWidth * 2 },
  runHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  output: { marginBottom: -space.md },
});
