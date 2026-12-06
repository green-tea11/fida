/** Форматирование дат, размеров и чисел для русского интерфейса. */

const DAY = 24 * 60 * 60 * 1000;

const startOfDay = (date: Date): number => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/** Русское склонение: plural(5, ['чат', 'чата', 'чатов']) → «чатов». */
export function plural(n: number, forms: readonly [string, string, string]): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return forms[0];
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return forms[1];
  return forms[2];
}

export const countLabel = (n: number, forms: readonly [string, string, string]): string =>
  `${n.toLocaleString('ru-RU')} ${plural(n, forms)}`;

export type DateGroup = 'today' | 'yesterday' | 'week' | 'month' | 'older';

export const DATE_GROUP_ORDER: readonly DateGroup[] = ['today', 'yesterday', 'week', 'month', 'older'];

export const DATE_GROUP_LABEL: Record<DateGroup, string> = {
  today: 'Сегодня',
  yesterday: 'Вчера',
  week: 'Последние 7 дней',
  month: 'Последние 30 дней',
  older: 'Ранее',
};

export function dateGroup(iso: string, now = new Date()): DateGroup {
  const diff = startOfDay(now) - startOfDay(new Date(iso));
  if (diff <= 0) return 'today';
  if (diff <= DAY) return 'yesterday';
  if (diff <= 7 * DAY) return 'week';
  if (diff <= 30 * DAY) return 'month';
  return 'older';
}

const timeFormat = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' });
const dayFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' });
const fullFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });

export function formatTime(iso: string): string {
  return timeFormat.format(new Date(iso));
}

/** «сегодня в 09:00», «завтра в 07:00», «вчера в 18:30», «12 марта в 10:00», «3 января 2025 г.». */
export function formatMoment(iso: string, now = new Date()): string {
  const date = new Date(iso);
  const diff = startOfDay(date) - startOfDay(now);
  const time = timeFormat.format(date);
  if (diff === 0) return `сегодня в ${time}`;
  if (diff === DAY) return `завтра в ${time}`;
  if (diff === -DAY) return `вчера в ${time}`;
  if (date.getFullYear() === now.getFullYear()) return `${dayFormat.format(date)} в ${time}`;
  return fullFormat.format(date);
}

export function formatDay(iso: string): string {
  return fullFormat.format(new Date(iso));
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} КБ`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} МБ`;
}

export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

/** До двух инициалов для аватара. */
export const initials = (name: string): string =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('') || '·';
