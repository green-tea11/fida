const DAY_MS = 24 * 60 * 60 * 1000;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const TODAY = new Set(['today', 'сегодня']);
const YESTERDAY = new Set(['yesterday', 'вчера']);

/** Calendar day (YYYY-MM-DD) of an instant in a time zone. */
export function localDay(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

/** How far the zone's wall clock is ahead of UTC at this instant, in ms. */
function zoneOffset(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date);
  const value = (type: string): number => Number(parts.find((part) => part.type === type)?.value ?? 0);
  const wall = Date.UTC(value('year'), value('month') - 1, value('day'), value('hour'), value('minute'), value('second'));
  return wall - Math.floor(date.getTime() / 1000) * 1000;
}

/** The instant a calendar day begins in a time zone (twice corrected, so DST switches land right). */
export function startOfLocalDay(day: string, timeZone: string): Date {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number];
  const midnightUtc = Date.UTC(year, month - 1, date);
  const first = midnightUtc - zoneOffset(new Date(midnightUtc), timeZone);
  return new Date(midnightUtc - zoneOffset(new Date(first), timeZone));
}

function shiftDay(day: string, days: number): string {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, date) + days * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Turns a tool's date argument into an ISO instant: `YYYY-MM-DD` (start of that day in the user's
 * zone), `today`/`сегодня`, `yesterday`/`вчера`, or a full ISO timestamp. Anything else → null.
 */
export function parseDateBound(raw: unknown, now: Date, timeZone: string): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const value = raw.trim().toLowerCase();
  const today = localDay(now, timeZone);
  if (TODAY.has(value)) return startOfLocalDay(today, timeZone).toISOString();
  if (YESTERDAY.has(value)) return startOfLocalDay(shiftDay(today, -1), timeZone).toISOString();
  if (ISO_DAY.test(value)) return startOfLocalDay(value, timeZone).toISOString();
  const parsed = Date.parse(raw.trim());
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
}

function plural(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

/** «сегодня», «вчера», «4 дня назад», «20 ноября», «20 ноября 2025». */
export function relativeDay(iso: string, now: Date, timeZone: string): string {
  const date = new Date(iso);
  const day = localDay(date, timeZone);
  const today = localDay(now, timeZone);
  const days = Math.round((Date.parse(today) - Date.parse(day)) / DAY_MS);
  if (days === 0) return 'сегодня';
  if (days === 1) return 'вчера';
  if (days > 1 && days < 7) return `${days} ${plural(days, 'день', 'дня', 'дней')} назад`;
  const sameYear = day.slice(0, 4) === today.slice(0, 4);
  return new Intl.DateTimeFormat('ru-RU', { timeZone, day: 'numeric', month: 'long', ...(sameYear ? {} : { year: 'numeric' }) })
    .format(date)
    .replace(/\s*г\.$/, '');
}

/** «20 нояб. 2026, 13:00» — compact date and time for transcripts. */
export function shortDateTime(iso: string, timeZone: string): string {
  const date = new Date(iso);
  const day = new Intl.DateTimeFormat('ru-RU', { timeZone, day: 'numeric', month: 'short', year: 'numeric' }).format(date).replace(/\s*г\.$/, '');
  const time = new Intl.DateTimeFormat('ru-RU', { timeZone, hour: '2-digit', minute: '2-digit' }).format(date);
  return `${day}, ${time}`;
}
