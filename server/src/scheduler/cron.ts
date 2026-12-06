import { Cron } from 'croner';

export const MIN_INTERVAL_MINUTES = 15;

const WEEKDAYS_DATIVE = ['воскресеньям', 'понедельникам', 'вторникам', 'средам', 'четвергам', 'пятницам', 'субботам', 'воскресеньям'];

export function plural(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

const pad = (value: string): string => value.padStart(2, '0');
const isNumber = (value: string): boolean => /^\d+$/.test(value);

function joinRu(items: readonly string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} и ${items[items.length - 1]}`;
}

function describeWeekdays(field: string): string | null {
  if (field === '1-5') return 'По будням';
  if (field === '0,6' || field === '6,0' || field === '6,7') return 'По выходным';
  if (!/^[0-7](,[0-7])*$/.test(field)) return null;
  const days = [...new Set(field.split(',').map(Number))].sort((a, b) => ((a || 7) - (b || 7)));
  return `По ${joinRu(days.map((day) => WEEKDAYS_DATIVE[day] ?? ''))}`;
}

/** Human Russian label for the common schedules the app offers; a generic label otherwise. */
export function describeCron(cron: string): string {
  const fields = cron.trim().split(/\s+/);
  if (fields.length !== 5) return `По расписанию: ${cron}`;
  const [minute, hour, day, month, weekday] = fields as [string, string, string, string, string];
  const every = /^\*\/(\d+)$/;

  if (every.test(minute) && hour === '*' && day === '*' && month === '*' && weekday === '*') {
    const n = Number(every.exec(minute)?.[1]);
    return `Каждые ${n} ${plural(n, 'минуту', 'минуты', 'минут')}`;
  }
  if (isNumber(minute) && hour === '*' && day === '*' && month === '*' && weekday === '*') {
    return minute === '0' ? 'Каждый час' : `Каждый час в ${pad(minute)} мин.`;
  }
  if (isNumber(minute) && every.test(hour) && day === '*' && month === '*' && weekday === '*') {
    const n = Number(every.exec(hour)?.[1]);
    return `Каждые ${n} ${plural(n, 'час', 'часа', 'часов')}`;
  }
  if (!isNumber(minute) || !isNumber(hour) || month !== '*') return `По расписанию: ${cron}`;
  const time = `${pad(hour)}:${pad(minute)}`;
  if (day === '*' && weekday === '*') return `Каждый день в ${time}`;
  if (isNumber(day) && weekday === '*') return `Ежемесячно, ${day}-го числа в ${time}`;
  if (day === '*') {
    const days = describeWeekdays(weekday);
    if (days) return `${days} в ${time}`;
  }
  return `По расписанию: ${cron}`;
}

export type CronCheck = { ok: true; nextRun: Date } | { ok: false; message: string };

/** Validates a 5-field cron in a timezone and rejects schedules firing more than every 15 minutes. */
export function validateCron(cron: string, timezone: string, now: Date): CronCheck {
  const normalized = cron.trim().replace(/\s+/g, ' ');
  if (normalized.split(' ').length !== 5) {
    return { ok: false, message: 'Расписание должно состоять из 5 полей: минута час день месяц день_недели' };
  }
  let job: Cron;
  try {
    job = new Cron(normalized, { timezone, paused: true });
  } catch {
    return { ok: false, message: 'Некорректное расписание' };
  }
  const runs = job.nextRuns(6, now);
  job.stop();
  const first = runs[0];
  if (!first) return { ok: false, message: 'По этому расписанию задача никогда не запустится' };
  const tooFrequent = runs.some((run, index) => {
    const previous = runs[index - 1];
    return previous !== undefined && run.getTime() - previous.getTime() < MIN_INTERVAL_MINUTES * 60_000;
  });
  if (tooFrequent) {
    return { ok: false, message: `Задача не может запускаться чаще, чем раз в ${MIN_INTERVAL_MINUTES} минут` };
  }
  return { ok: true, nextRun: first };
}

export function nextRunAt(cron: string, timezone: string, now: Date): Date | null {
  try {
    const job = new Cron(cron, { timezone, paused: true });
    const next = job.nextRun(now);
    job.stop();
    return next;
  } catch {
    return null;
  }
}
