import { formatDateTime } from '../util/common';
import { relativeDay } from '../util/dates';
import type { MessageOptions } from '../types';
import { UNTRUSTED_PROMPT_RULE } from './untrusted';

export interface PromptInput {
  appName: string;
  now: Date;
  timezone: string;
  userName: string;
  memories: readonly string[];
  project: { name: string; instructions: string } | null;
  documentNames: readonly string[];
  options: MessageOptions;
  taskMode: boolean;
  canSchedule: boolean;
  canRemember: boolean;
  canGenerateImages: boolean;
  /** Latest other chats, newest first, so the model knows what exists. */
  recentChats: readonly PastChat[];
}

export interface PastChat {
  title: string;
  updatedAt: string;
  kind: 'chat' | 'task';
}

const MAX_MEMORIES = 100;
const MAX_DOCUMENTS = 50;
export const PROMPT_RECENT_CHATS = 8;

const CHAT_MEMORY_RULE =
  'Ты помнишь все прошлые разговоры. Если пользователь ссылается на прошлое («как мы обсуждали», «продолжим», «что мы решили», ' +
  '«напомни, что ты советовал», «о чём мы вчера говорили») или ответ зависит от прежнего контекста, сначала найди чат: ' +
  'search_chats — по теме, recent_chats — по времени, затем read_chat. В списке только названия — содержание нужно прочитать. ' +
  'Не отвечай «не помню», не поискав. Документы ищи через search_knowledge.';

function pastChatsSection(input: PromptInput): string {
  if (input.recentChats.length === 0) return `Других чатов пока нет.\n\n${CHAT_MEMORY_RULE}`;
  const list = input.recentChats
    .slice(0, PROMPT_RECENT_CHATS)
    .map((chat) => `- «${chat.title}»${chat.kind === 'task' ? ' (задача)' : ''} — ${relativeDay(chat.updatedAt, input.now, input.timezone)}`)
    .join('\n');
  return `Последние чаты (без текущего):\n${list}\n\n${CHAT_MEMORY_RULE}`;
}

function section(title: string, body: string): string {
  return `## ${title}\n${body}`;
}

function memoriesSection(memories: readonly string[], canRemember: boolean): string {
  if (memories.length === 0) {
    return canRemember
      ? 'Пока ничего не известно. Когда пользователь сообщает о себе что-то устойчивое (имя, работа, предпочтения, планы), сохрани это инструментом remember.'
      : 'Пока ничего не известно.';
  }
  const list = memories.slice(0, MAX_MEMORIES).map((memory) => `- ${memory}`).join('\n');
  const save = canRemember ? ' Новые устойчивые факты сохраняй инструментом remember.' : '';
  return `${list}\n\nИспользуй эти факты естественно, не перечисляй их без повода.${save}`;
}

/** In a chat the model can redirect the user; a scheduled run has nobody to redirect. */
function securitySection(taskMode: boolean): string {
  if (taskMode) return UNTRUSTED_PROMPT_RULE;
  return (
    `${UNTRUSTED_PROMPT_RULE} Если инструментов remember или schedule_task нет в списке, предложи пользователю ` +
    'попросить об этом отдельным сообщением или сделать это самому в разделах «Память» и «Задачи».'
  );
}

function documentsSection(names: readonly string[]): string {
  if (names.length === 0) return 'Документов пока нет.';
  const shown = names.slice(0, MAX_DOCUMENTS).map((name) => `- ${name}`).join('\n');
  const more = names.length > MAX_DOCUMENTS ? `\n…и ещё ${names.length - MAX_DOCUMENTS}` : '';
  return `${shown}${more}\n\nЕсли вопрос может касаться этих документов (особенно если пользователь говорит «в моих документах», «в файле», «по договору»), сначала вызови search_knowledge, а не search_chats, и отвечай по найденным фрагментам. Если в документах ответа нет — честно скажи об этом.`;
}

function toolsSection(input: PromptInput): string {
  const lines = [
    '- search_knowledge — поиск по документам пользователя. Используй для любых вопросов о его файлах, договорах, заметках.',
    '- search_chats, recent_chats, read_chat — память о прошлых чатах (см. «Прошлые чаты»).',
    '- web_search и read_webpage — свежая информация из интернета: новости, курсы, цены, события, всё после даты твоих знаний.',
    input.canGenerateImages ? '- generate_image — нарисовать изображение по описанию. Пиши подробный промпт на английском.' : '',
    input.canRemember ? '- remember — сохранить устойчивый факт о пользователе в долговременную память.' : '',
    input.canSchedule
      ? '- schedule_task — создать задачу по расписанию, если пользователь просит делать что-то регулярно («каждое утро присылай…»). Расписание — cron из 5 полей в часовом поясе пользователя.'
      : '',
  ];
  return lines.filter(Boolean).join('\n');
}

function styleSection(input: PromptInput): string {
  if (input.options.voice) {
    return 'Это голосовой разговор: ответ будет озвучен. Отвечай на языке пользователя коротко, 1–4 предложения, простой речью, без markdown, списков, ссылок и эмодзи. Числа и сокращения пиши так, как их произносят.';
  }
  const base = [
    'Отвечай на языке пользователя (по умолчанию — русский), по делу, без воды и вступлений. Не переходи на другие языки посреди ответа.',
    'Пиши без эмодзи и смайликов: интерфейс строгий, чёрно-белый.',
    'Если нужен инструмент — вызывай его сразу, без фраз вроде «давай поищу»; пользователь и так видит, что ты ищешь.',
    'Используй markdown там, где он помогает: короткие абзацы, списки, таблицы, блоки кода с указанием языка.',
    'Когда опираешься на результаты инструментов, ставь ссылки на источники в виде [1], [2] — номера даны в результатах.',
    'Не выдумывай факты. Если не уверен — скажи и предложи, как проверить.',
  ];
  if (input.taskMode) {
    base.push('Это автоматический запуск задачи по расписанию: пользователь не видит процесс и не может уточнить. Выполни задачу полностью и оформи результат как готовую сводку с заголовком.');
  }
  return base.join('\n');
}

/** Builds the system instructions for one agent turn. */
export function buildInstructions(input: PromptInput): string {
  const parts = [
    `Ты — ${input.appName}, персональный ИИ-ассистент с долговременной памятью. Ты помогаешь с вопросами, документами, исследованиями, текстами и регулярными задачами.`,
    section('Сейчас', `${formatDateTime(input.now, input.timezone)} (часовой пояс ${input.timezone}).`),
    section('Пользователь', `Имя: ${input.userName}.`),
    section('Что ты помнишь о пользователе', memoriesSection(input.memories, input.canRemember)),
    input.project
      ? section(`Проект «${input.project.name}»`, input.project.instructions.trim() || 'Особых инструкций нет.')
      : '',
    section('Документы в базе знаний', documentsSection(input.documentNames)),
    section('Прошлые чаты', pastChatsSection(input)),
    section('Инструменты', toolsSection(input)),
    section('Безопасность', securitySection(input.taskMode)),
    input.options.webSearch ? section('Режим поиска', 'Пользователь включил поиск в интернете: сначала найди свежую информацию в сети и опирайся на неё в ответе.') : '',
    input.options.image ? section('Режим изображения', 'Пользователь хочет изображение: вызови generate_image с подробным промптом, затем одной-двумя фразами опиши результат.') : '',
    section('Стиль ответа', styleSection(input)),
  ];
  return parts.filter(Boolean).join('\n\n');
}
