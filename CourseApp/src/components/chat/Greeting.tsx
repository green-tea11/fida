import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { BookOpen, CalendarClock, Globe, History, ImagePlus, NotebookPen } from 'lucide-react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import type { Project, ServerFeatures, SendOptions, Stats } from '../../api/types';
import { useTheme } from '../../theme/ThemeProvider';
import { radius, space, type as typeScale } from '../../theme/tokens';
import { countLabel } from '../../lib/format';
import { AppText, Icon, IconComponent } from '../ui';
import { ThinkingOrb } from '../orb/ThinkingOrb';

export interface Suggestion {
  icon: IconComponent;
  text: string;
  options: SendOptions;
}

function buildSuggestions(features: ServerFeatures, stats: Stats | null, project: Project | null): Suggestion[] {
  const list: Suggestion[] = [];
  if (project) {
    list.push({ icon: BookOpen, text: `Что самое важное в материалах проекта «${project.name}»?`, options: {} });
    list.push({ icon: NotebookPen, text: 'Составь план работы по этому проекту на неделю', options: {} });
    if (features.webSearch) {
      list.push({ icon: Globe, text: 'Найди свежие источники по теме проекта', options: { webSearch: true } });
    }
    return list;
  }
  if (features.webSearch) {
    list.push({ icon: Globe, text: 'Что важного произошло в мире ИИ за эту неделю?', options: { webSearch: true } });
  }
  // Ассистент помнит прошлые разговоры — с чего удобно начать, если они уже есть
  if ((stats?.chats ?? 0) > 1) {
    list.push({ icon: History, text: 'О чём мы говорили на этой неделе?', options: {} });
  }
  if ((stats?.documents ?? 0) > 0) {
    list.push({ icon: BookOpen, text: 'Сделай краткий конспект по моим документам', options: {} });
  }
  if (features.imageGeneration) {
    list.push({ icon: ImagePlus, text: 'Нарисуй обложку для доклада в спокойных тонах', options: { image: true } });
  }
  list.push({ icon: CalendarClock, text: 'Каждое утро в 8:00 присылай мне сводку новостей', options: {} });
  return list.slice(0, 4);
}

/** Одна живая строка под приветствием: то, что помощник знает прямо сейчас. */
function liveFact(stats: Stats | null, project: Project | null): string {
  if (project) {
    const parts = [countLabel(project.documentCount, ['документ', 'документа', 'документов'])];
    if (project.instructions.trim()) parts.push('свои инструкции');
    return `В проекте ${parts.join(' и ')}. ${project.description || 'Все чаты здесь видят его материалы.'}`;
  }
  if (!stats) return 'Спросите что угодно — я найду ответ в ваших документах, прошлых чатах или в интернете.';
  if (stats.unreadTaskRuns > 0) {
    return `Задачи по расписанию оставили ${countLabel(stats.unreadTaskRuns, ['новый результат', 'новых результата', 'новых результатов'])}.`;
  }
  if (stats.documents > 0) {
    return `В памяти ${countLabel(stats.documents, ['документ', 'документа', 'документов'])} — ${countLabel(stats.chunks, ['фрагмент', 'фрагмента', 'фрагментов'])}. Спросите о любом из них.`;
  }
  if (stats.memories > 0) {
    return `Я помню о вас ${countLabel(stats.memories, ['факт', 'факта', 'фактов'])} из прошлых разговоров.`;
  }
  return 'Загрузите документы в библиотеку — и я буду отвечать по ним, ничего не забывая.';
}

/** Шар на пустом экране чата — главный образ приложения. */
const HERO_ORB = 196;

export function Greeting({
  features,
  stats,
  project,
  attentive,
  onSuggestion,
}: {
  features: ServerFeatures;
  stats: Stats | null;
  project: Project | null;
  /** Человек начал печатать: шар переходит из «дыхания» в «слушаю». */
  attentive: boolean;
  onSuggestion: (suggestion: Suggestion) => void;
}) {
  const { colors } = useTheme();
  const suggestions = buildSuggestions(features, stats, project);
  const orbState = attentive ? 'listening' : 'breathing';

  return (
    <Animated.View entering={FadeIn.duration(320)} style={styles.wrap}>
      <View style={styles.hero} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Animated.View key={orbState} entering={FadeIn.duration(520)} exiting={FadeOut.duration(420)} style={styles.heroOrb}>
          <ThinkingOrb state={orbState} size={HERO_ORB} />
        </Animated.View>
      </View>
      <AppText style={[typeScale.greeting, styles.center, { color: colors.text }]} accessibilityRole="header">
        {project ? project.name : 'Чем помочь?'}
      </AppText>
      <AppText variant="small" tone="muted" style={[styles.center, styles.fact]}>
        {liveFact(stats, project)}
      </AppText>
      <View style={[styles.list, { borderTopColor: colors.border }]}>
        {suggestions.map((suggestion) => (
          <Pressable
            key={suggestion.text}
            onPress={() => onSuggestion(suggestion)}
            accessibilityRole="button"
            style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
              styles.row,
              { borderBottomColor: colors.border },
              (pressed || hovered) && { backgroundColor: colors.surface },
            ]}
          >
            <Icon icon={suggestion.icon} size={18} color="muted" />
            <AppText variant="small" style={styles.rowText}>
              {suggestion.text}
            </AppText>
          </Pressable>
        ))}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { width: '100%', maxWidth: 560, alignSelf: 'center', paddingHorizontal: space.xl, gap: space.md },
  hero: { width: HERO_ORB, height: HERO_ORB, alignSelf: 'center', marginBottom: space.sm },
  heroOrb: { ...StyleSheet.absoluteFillObject },
  center: { textAlign: 'center' },
  fact: { maxWidth: 360, alignSelf: 'center', marginBottom: space.md },
  list: { borderTopWidth: StyleSheet.hairlineWidth * 2 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 52,
    paddingHorizontal: space.xs,
    borderBottomWidth: StyleSheet.hairlineWidth * 2,
    borderRadius: radius.row - 8,
  },
  rowText: { flex: 1 },
});
