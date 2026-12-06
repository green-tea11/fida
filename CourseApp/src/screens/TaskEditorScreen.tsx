import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Minus, Plus } from 'lucide-react-native';
import { errorMessage } from '../api/client';
import { api, TaskInput } from '../api/endpoints';
import { useAppData } from '../state/AppDataProvider';
import { useTheme } from '../theme/ThemeProvider';
import { radius, space } from '../theme/tokens';
import { confirmAction } from '../lib/dialogs';
import {
  defaultSchedule,
  describeSchedule,
  deviceTimezone,
  FREQUENCIES,
  fromCron,
  HOUR_STEPS,
  pad2,
  ScheduleDraft,
  toCron,
  WEEKDAYS,
} from '../lib/schedule';
import type { RootScreenProps } from '../navigation/types';
import {
  AppText,
  Button,
  ChoiceRow,
  IconButton,
  InlineError,
  Screen,
  SectionLabel,
  SkeletonRows,
  TextField,
  Toggle,
} from '../components/ui';

/** Счётчик с кнопками − и +: час и минута без системного пикера, одинаково на всех платформах. */
function Stepper({ label, value, min, max, step = 1, onChange }: { label: string; value: number; min: number; max: number; step?: number; onChange: (n: number) => void }) {
  const { colors } = useTheme();
  const wrap = (n: number) => (n > max ? min : n < min ? max - ((max - min) % step) : n);
  return (
    <View style={[styles.stepper, { borderColor: colors.control }]} accessibilityLabel={`${label}: ${value}`}>
      <IconButton icon={Minus} label={`Уменьшить: ${label}`} size={36} iconSize={16} onPress={() => onChange(wrap(value - step))} />
      <AppText variant="title" style={styles.stepperValue}>
        {pad2(value)}
      </AppText>
      <IconButton icon={Plus} label={`Увеличить: ${label}`} size={36} iconSize={16} onPress={() => onChange(wrap(value + step))} />
    </View>
  );
}

export function TaskEditorScreen({ navigation, route }: RootScreenProps<'TaskEditor'>) {
  const { colors } = useTheme();
  const taskId = route.params?.taskId;
  const { projects, refreshStats } = useAppData();
  const [title, setTitle] = useState('');
  const [prompt, setPrompt] = useState('');
  const [schedule, setSchedule] = useState<ScheduleDraft>(defaultSchedule());
  const [webSearch, setWebSearch] = useState(true);
  const [enabled, setEnabled] = useState(true);
  const [projectId, setProjectId] = useState<string>('');
  const [timezone, setTimezone] = useState(deviceTimezone());
  const [loading, setLoading] = useState(Boolean(taskId));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!taskId) return;
    api.tasks
      .get(taskId)
      .then(({ task }) => {
        setTitle(task.title);
        setPrompt(task.prompt);
        setSchedule(fromCron(task.cron));
        setWebSearch(task.webSearch);
        setEnabled(task.enabled);
        setProjectId(task.projectId ?? '');
        setTimezone(task.timezone);
      })
      .catch((err: unknown) => setError(errorMessage(err)))
      .finally(() => setLoading(false));
  }, [taskId]);

  const patch = (update: Partial<ScheduleDraft>) => setSchedule((prev) => ({ ...prev, ...update }));

  const save = async () => {
    if (!title.trim() || !prompt.trim()) {
      setError('Нужны название и описание задачи');
      return;
    }
    setSaving(true);
    setError(null);
    const body: TaskInput = {
      title: title.trim(),
      prompt: prompt.trim(),
      cron: toCron(schedule),
      timezone,
      enabled,
      webSearch,
      projectId: projectId || null,
    };
    try {
      const saved = taskId ? await api.tasks.update(taskId, body) : await api.tasks.create(body);
      void refreshStats();
      if (taskId) navigation.goBack();
      else navigation.replace('Task', { taskId: saved.id });
    } catch (err) {
      setError(errorMessage(err));
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!taskId) return;
    const ok = await confirmAction({
      title: 'Удалить задачу?',
      message: 'Расписание остановится. Чат задачи с результатами останется.',
      confirmLabel: 'Удалить',
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.tasks.remove(taskId);
      // назад к списку: закрываются и редактор, и экран удалённой задачи (navigate в React Navigation 7 их бы оставил)
      navigation.popTo('Tasks');
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const showsTime = schedule.frequency !== 'custom';

  return (
    <Screen title={taskId ? 'Изменить задачу' : 'Новая задача'} nav="close">
      {loading ? (
        <SkeletonRows count={4} />
      ) : (
        <View style={styles.form}>
          <TextField label="Название" value={title} onChangeText={setTitle} maxLength={120} placeholder="Утренняя сводка" autoFocus={!taskId} />
          <TextField
            label="Что сделать"
            value={prompt}
            onChangeText={setPrompt}
            multiline
            lines={5}
            maxLength={8000}
            placeholder="Найди главные новости об искусственном интеллекте за сутки и перескажи в пяти пунктах со ссылками"
          />

          <SectionLabel style={styles.section}>Расписание</SectionLabel>
          <ChoiceRow
            label="Частота"
            options={FREQUENCIES}
            value={schedule.frequency}
            onChange={(frequency) => patch({ frequency })}
          />

          {schedule.frequency === 'weekly' ? (
            <ChoiceRow
              label="День недели"
              options={WEEKDAYS.map((d) => ({ value: d.value, label: d.short }))}
              value={schedule.weekday}
              onChange={(weekday) => patch({ weekday })}
            />
          ) : null}

          {schedule.frequency === 'hourly' ? (
            <ChoiceRow
              label="Интервал"
              options={HOUR_STEPS.map((h) => ({ value: h, label: `${h} ч` }))}
              value={schedule.everyHours}
              onChange={(everyHours) => patch({ everyHours })}
            />
          ) : null}

          {showsTime ? (
            <View style={styles.time}>
              {schedule.frequency !== 'hourly' ? (
                <Stepper label="Час" value={schedule.hour} min={0} max={23} onChange={(hour) => patch({ hour })} />
              ) : null}
              <AppText variant="title" tone="muted">
                :
              </AppText>
              <Stepper label="Минуты" value={schedule.minute} min={0} max={55} step={5} onChange={(minute) => patch({ minute })} />
            </View>
          ) : (
            <TextField
              label="Cron-выражение"
              value={schedule.custom}
              onChangeText={(custom) => patch({ custom })}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="0 9 * * 1-5"
              hint="Минута, час, день месяца, месяц, день недели. Не чаще раза в 15 минут."
            />
          )}

          <View style={[styles.summary, { backgroundColor: colors.surface }]}>
            <AppText variant="label">{describeSchedule(schedule)}</AppText>
            <AppText variant="meta" tone="muted">
              Часовой пояс: {timezone}
            </AppText>
          </View>

          <SectionLabel style={styles.section}>Параметры</SectionLabel>
          <View style={styles.switchRow}>
            <View style={styles.flex}>
              <AppText variant="body">Поиск в интернете</AppText>
              <AppText variant="meta" tone="muted">
                Агент сможет искать и читать страницы
              </AppText>
            </View>
            <Toggle value={webSearch} onChange={setWebSearch} label="Поиск в интернете" />
          </View>
          <View style={styles.switchRow}>
            <View style={styles.flex}>
              <AppText variant="body">Включена</AppText>
              <AppText variant="meta" tone="muted">
                Выключенная задача не запускается по расписанию
              </AppText>
            </View>
            <Toggle value={enabled} onChange={setEnabled} label="Задача включена" />
          </View>
          {projects.length ? (
            <>
              <AppText variant="label">Проект</AppText>
              <ChoiceRow
                label="Проект"
                options={[{ value: '', label: 'Без проекта' }, ...projects.map((p) => ({ value: p.id, label: p.name }))]}
                value={projectId}
                onChange={setProjectId}
              />
            </>
          ) : null}

          {error ? <InlineError message={error} /> : null}
          <Button label={taskId ? 'Сохранить' : 'Создать задачу'} onPress={() => void save()} loading={saving} block />
          {taskId ? <Button label="Удалить задачу" variant="danger" onPress={() => void remove()} block /> : null}
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  form: { gap: space.lg, paddingTop: space.md },
  section: { paddingHorizontal: 0, paddingBottom: 0 },
  time: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  stepper: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: radius.pill, padding: 4, gap: space.xs },
  stepperValue: { minWidth: 36, textAlign: 'center', fontFamily: 'Onest_400Regular' },
  summary: { borderRadius: radius.row, padding: space.md, gap: 2 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: space.lg },
  flex: { flex: 1 },
});
