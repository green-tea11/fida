import type { OrbState } from 'thinking-orbs/engine';
import type { ToolName } from '../../api/types';

/** Все девять анимаций thinking-orbs — по одной на то, чем сейчас занят ассистент. */
export const ORB_STATES: readonly OrbState[] = [
  'working',
  'searching',
  'solving',
  'listening',
  'connecting',
  'weaving',
  'composing',
  'breathing',
  'shaping',
];

/** Цвет точек: ink — основной белый, accent — чистый белый (когда ассистент слушает вас). */
export type OrbTone = 'ink' | 'accent';

const TOOL_ORB: Partial<Record<ToolName, OrbState>> = {
  search_knowledge: 'searching', // скан-меридиан проходит по глобусу из точек
  web_search: 'searching',
  read_webpage: 'composing', // волнистая лента — читает и складывает текст
  search_chats: 'connecting', // созвездие связывается — вспоминает прошлые разговоры
  recent_chats: 'connecting',
  read_chat: 'connecting',
  generate_image: 'shaping', // контур перетекает: круг → треугольник → квадрат
  remember: 'weaving', // три нити сплетаются — запоминает
  schedule_task: 'working', // частицы на наклонных орбитах — ставит задачу
};

export function orbForTool(tool: ToolName): OrbState {
  return TOOL_ORB[tool] ?? 'working';
}

/**
 * Поля настроек thinking-orbs, которые задают количество точек (кольца, точки на кольце, нити,
 * узлы). Автор настроил плотность под 64 px; на крупном шаре точек становится маловато — их
 * число умножаем, а размеры точек, скорость и форма остаются авторскими.
 */
const COUNT_FIELDS = ['latRings', 'lonDensity', 'rings', 'segs', 'strandN', 'ghostN', 'orbitN', 'nodeN'] as const;

export function denserOrb<T extends object>(opts: T, factor: number): T {
  if (factor === 1) return opts;
  const scaled = { ...opts } as Record<string, unknown>;
  for (const field of COUNT_FIELDS) {
    const value = scaled[field];
    if (typeof value === 'number' && value > 0) scaled[field] = Math.round(value * factor);
  }
  return scaled as T;
}

export type VoicePhase = 'idle' | 'listening' | 'thinking' | 'speaking';

const VOICE_ORB: Record<VoicePhase, { state: OrbState; tone: OrbTone }> = {
  idle: { state: 'breathing', tone: 'ink' },
  listening: { state: 'listening', tone: 'accent' },
  thinking: { state: 'solving', tone: 'ink' },
  speaking: { state: 'composing', tone: 'ink' },
};

export function orbForVoice(phase: VoicePhase): { state: OrbState; tone: OrbTone } {
  return VOICE_ORB[phase];
}
