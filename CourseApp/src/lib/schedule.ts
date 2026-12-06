/**
 * Расписание задач. Пользователь выбирает понятный пресет, на сервер уходит cron-выражение.
 * Произвольное выражение тоже можно ввести — сервер его проверит.
 */

export type Frequency = 'daily' | 'weekdays' | 'weekly' | 'hourly' | 'custom';

export interface ScheduleDraft {
  frequency: Frequency;
  hour: number;
  minute: number;
  /** 0 — воскресенье, как в cron. */
  weekday: number;
  /** Для «каждые N часов». */
  everyHours: number;
  custom: string;
}

export const FREQUENCIES: readonly { value: Frequency; label: string }[] = [
  { value: 'daily', label: 'Каждый день' },
  { value: 'weekdays', label: 'По будням' },
  { value: 'weekly', label: 'Раз в неделю' },
  { value: 'hourly', label: 'Каждые N часов' },
  { value: 'custom', label: 'Cron' },
];

/** Винительный падеж нужен для фразы «каждую среду». */
export const WEEKDAYS: readonly { value: number; short: string; every: string }[] = [
  { value: 1, short: 'Пн', every: 'каждый понедельник' },
  { value: 2, short: 'Вт', every: 'каждый вторник' },
  { value: 3, short: 'Ср', every: 'каждую среду' },
  { value: 4, short: 'Чт', every: 'каждый четверг' },
  { value: 5, short: 'Пт', every: 'каждую пятницу' },
  { value: 6, short: 'Сб', every: 'каждую субботу' },
  { value: 0, short: 'Вс', every: 'каждое воскресенье' },
];

export const HOUR_STEPS: readonly number[] = [1, 2, 3, 4, 6, 8, 12];

export const TIME_PRESETS: readonly { hour: number; minute: number }[] = [
  { hour: 7, minute: 0 },
  { hour: 8, minute: 0 },
  { hour: 9, minute: 0 },
  { hour: 12, minute: 0 },
  { hour: 18, minute: 0 },
  { hour: 21, minute: 0 },
];

export const defaultSchedule = (): ScheduleDraft => ({
  frequency: 'daily',
  hour: 9,
  minute: 0,
  weekday: 1,
  everyHours: 4,
  custom: '0 9 * * *',
});

export function toCron(draft: ScheduleDraft): string {
  const { minute, hour } = draft;
  switch (draft.frequency) {
    case 'daily':
      return `${minute} ${hour} * * *`;
    case 'weekdays':
      return `${minute} ${hour} * * 1-5`;
    case 'weekly':
      return `${minute} ${hour} * * ${draft.weekday}`;
    case 'hourly':
      return `${minute} */${draft.everyHours} * * *`;
    case 'custom':
      return draft.custom.trim();
  }
}

const NUM = /^\d+$/;

/** Обратное преобразование для редактирования: узнаём пресет, иначе — своё выражение. */
export function fromCron(cron: string): ScheduleDraft {
  const base: ScheduleDraft = { ...defaultSchedule(), custom: cron };
  const parts = cron.trim().split(/\s+/);
  if (parts.length !== 5) return { ...base, frequency: 'custom' };
  const [m = '', h = '', dom = '', mon = '', dow = ''] = parts;
  if (!NUM.test(m) || dom !== '*' || mon !== '*') return { ...base, frequency: 'custom' };
  const minute = Number(m);
  const every = /^\*\/(\d+)$/.exec(h);
  if (every && dow === '*') return { ...base, frequency: 'hourly', minute, everyHours: Number(every[1]) };
  if (!NUM.test(h)) return { ...base, frequency: 'custom' };
  const hour = Number(h);
  if (dow === '*') return { ...base, frequency: 'daily', hour, minute };
  if (dow === '1-5') return { ...base, frequency: 'weekdays', hour, minute };
  if (/^[0-6]$/.test(dow)) return { ...base, frequency: 'weekly', hour, minute, weekday: Number(dow) };
  return { ...base, frequency: 'custom' };
}

export const pad2 = (n: number): string => n.toString().padStart(2, '0');

export function describeSchedule(draft: ScheduleDraft): string {
  const time = `${pad2(draft.hour)}:${pad2(draft.minute)}`;
  switch (draft.frequency) {
    case 'daily':
      return `Каждый день в ${time}`;
    case 'weekdays':
      return `По будням в ${time}`;
    case 'weekly': {
      const phrase = WEEKDAYS.find((d) => d.value === draft.weekday)?.every ?? 'каждый понедельник';
      return `${phrase[0]?.toUpperCase()}${phrase.slice(1)} в ${time}`;
    }
    case 'hourly':
      return `Каждые ${draft.everyHours} ч в :${pad2(draft.minute)}`;
    case 'custom':
      return `По расписанию ${draft.custom.trim() || '—'}`;
  }
}

export const deviceTimezone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Moscow';
  } catch {
    return 'Europe/Moscow';
  }
};
