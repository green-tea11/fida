import { describe, expect, it } from 'vitest';
import {
  countLabel,
  dateGroup,
  formatDuration,
  formatMoment,
  formatSize,
  initials,
  plural,
} from './format';

const FORMS = ['документ', 'документа', 'документов'] as const;

describe('plural', () => {
  it('follows Russian rules including the teens', () => {
    expect([0, 1, 2, 4, 5, 11, 12, 14, 21, 22, 25, 101, 111].map((n) => plural(n, FORMS))).toEqual([
      'документов',
      'документ',
      'документа',
      'документа',
      'документов',
      'документов',
      'документов',
      'документов',
      'документ',
      'документа',
      'документов',
      'документ',
      'документов',
    ]);
    expect(countLabel(3, FORMS)).toBe('3 документа');
  });
});

describe('dates', () => {
  const now = new Date(2026, 11, 3, 14, 0);

  it('groups chats for the sidebar', () => {
    expect(dateGroup(new Date(2026, 11, 3, 1, 0).toISOString(), now)).toBe('today');
    expect(dateGroup(new Date(2026, 11, 2, 23, 0).toISOString(), now)).toBe('yesterday');
    expect(dateGroup(new Date(2026, 10, 28).toISOString(), now)).toBe('week');
    expect(dateGroup(new Date(2026, 10, 10).toISOString(), now)).toBe('month');
    expect(dateGroup(new Date(2025, 0, 1).toISOString(), now)).toBe('older');
  });

  it('formats moments relative to today', () => {
    expect(formatMoment(new Date(2026, 11, 3, 9, 5).toISOString(), now)).toBe('сегодня в 09:05');
    expect(formatMoment(new Date(2026, 11, 4, 8, 0).toISOString(), now)).toBe('завтра в 08:00');
    expect(formatMoment(new Date(2026, 11, 2, 18, 30).toISOString(), now)).toBe('вчера в 18:30');
    expect(formatMoment(new Date(2026, 2, 12, 10, 0).toISOString(), now)).toBe('12 марта в 10:00');
    expect(formatMoment(new Date(2025, 0, 3, 10, 0).toISOString(), now)).toMatch(/^3 января 2025/);
  });
});

describe('sizes and durations', () => {
  it('uses Russian units and decimal comma', () => {
    expect(formatSize(512)).toBe('512 Б');
    expect(formatSize(2048)).toBe('2 КБ');
    expect(formatSize(5.5 * 1024 * 1024)).toBe('5,5 МБ');
    expect(formatDuration(65_400)).toBe('1:05');
    expect(formatDuration(-10)).toBe('0:00');
  });
});

describe('initials', () => {
  it('takes up to two initials', () => {
    expect(initials('Анна Сергеевна Иванова')).toBe('АС');
    expect(initials('fida')).toBe('F');
    expect(initials('')).toBe('·');
  });
});
