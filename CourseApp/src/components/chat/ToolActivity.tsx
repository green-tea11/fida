import React from 'react';
import { StyleSheet, View } from 'react-native';
import {
  BookOpen,
  CalendarClock,
  Check,
  CircleExclamationPoint,
  Globe,
  History,
  ImagePlus,
  Link,
  MessageSquare,
  MessagesSquare,
  NotebookPen,
} from 'lucide-react-native';
import type { ToolEvent, ToolName } from '../../api/types';
import { space } from '../../theme/tokens';
import { AppText, Icon, IconComponent } from '../ui';
import { ThinkingOrb } from '../orb/ThinkingOrb';
import { orbForTool } from '../orb/orbStates';

const TOOL_ICON: Record<ToolName, IconComponent> = {
  search_knowledge: BookOpen,
  search_chats: MessageSquare,
  recent_chats: History,
  read_chat: MessagesSquare,
  web_search: Globe,
  read_webpage: Link,
  generate_image: ImagePlus,
  remember: NotebookPen,
  schedule_task: CalendarClock,
};

/** Размер шара в строке действия — по высоте строки текста. */
const ROW_ORB = 18;

/**
 * Что делает агент: «Ищу в документах…», «Читаю страницу…».
 * Пока действие идёт, вместо значка — шар из точек с рисунком под это действие (поиск — скан
 * по глобусу, память о чатах — созвездие, картинка — перетекающий контур); готово — значок и
 * галочка; ошибка — восклицательный знак.
 */
export function ToolActivity({ tools }: { tools: ToolEvent[] }) {
  if (!tools.length) return null;
  return (
    <View style={styles.list} accessibilityLabel="Действия ассистента">
      {tools.map((tool) => (
        <View key={tool.id} style={styles.row}>
          {tool.status === 'running' ? (
            <ThinkingOrb state={orbForTool(tool.name)} size={ROW_ORB} tuning={20} />
          ) : (
            <Icon icon={TOOL_ICON[tool.name] ?? Globe} size={15} color="muted" />
          )}
          <AppText variant="meta" tone="muted" style={styles.label} numberOfLines={2}>
            {tool.label}
          </AppText>
          {tool.status === 'running' ? null : tool.status === 'done' ? (
            <Icon icon={Check} size={14} color="faint" />
          ) : (
            <Icon icon={CircleExclamationPoint} size={14} color="negative" />
          )}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: 6, marginBottom: space.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  label: { flexShrink: 1 },
});
