import { describe, expect, it } from 'vitest';
import { defaultSchedule, describeSchedule, fromCron, ScheduleDraft, toCron } from './schedule';

const draft = (patch: Partial<ScheduleDraft>): ScheduleDraft => ({ ...defaultSchedule(), ...patch });

describe('toCron', () => {
  it('builds expressions for every preset', () => {
    expect(toCron(draft({ frequency: 'daily', hour: 8, minute: 30 }))).toBe('30 8 * * *');
    expect(toCron(draft({ frequency: 'weekdays', hour: 9, minute: 0 }))).toBe('0 9 * * 1-5');
    expect(toCron(draft({ frequency: 'weekly', hour: 18, minute: 15, weekday: 5 }))).toBe('15 18 * * 5');
    expect(toCron(draft({ frequency: 'hourly', minute: 5, everyHours: 6 }))).toBe('5 */6 * * *');
    expect(toCron(draft({ frequency: 'custom', custom: '  0 12 1 * *  ' }))).toBe('0 12 1 * *');
  });
});

describe('fromCron', () => {
  it('recognises presets so the editor can show them again', () => {
    expect(fromCron('30 8 * * *')).toMatchObject({ frequency: 'daily', hour: 8, minute: 30 });
    expect(fromCron('0 9 * * 1-5')).toMatchObject({ frequency: 'weekdays', hour: 9, minute: 0 });
    expect(fromCron('15 18 * * 0')).toMatchObject({ frequency: 'weekly', weekday: 0, hour: 18 });
    expect(fromCron('5 */6 * * *')).toMatchObject({ frequency: 'hourly', everyHours: 6, minute: 5 });
  });

  it('falls back to a custom expression for anything else', () => {
    for (const cron of ['0 12 1 * *', '*/10 * * * *', '0 9 * * 1,3', 'garbage', '0 9 * *']) {
      expect(fromCron(cron)).toMatchObject({ frequency: 'custom', custom: cron });
    }
  });

  it('round-trips every preset through cron', () => {
    const presets: ScheduleDraft[] = [
      draft({ frequency: 'daily', hour: 7, minute: 45 }),
      draft({ frequency: 'weekdays', hour: 10, minute: 0 }),
      draft({ frequency: 'weekly', weekday: 3, hour: 21, minute: 5 }),
      draft({ frequency: 'hourly', everyHours: 2, minute: 0 }),
    ];
    for (const preset of presets) {
      expect(toCron(fromCron(toCron(preset)))).toBe(toCron(preset));
    }
  });
});

describe('describeSchedule', () => {
  it('reads as a Russian sentence', () => {
    expect(describeSchedule(draft({ frequency: 'daily', hour: 9, minute: 0 }))).toBe('Каждый день в 09:00');
    expect(describeSchedule(draft({ frequency: 'weekdays', hour: 8, minute: 5 }))).toBe('По будням в 08:05');
    expect(describeSchedule(draft({ frequency: 'weekly', weekday: 3, hour: 18, minute: 0 }))).toBe('Каждую среду в 18:00');
    expect(describeSchedule(draft({ frequency: 'weekly', weekday: 0, hour: 10, minute: 0 }))).toBe('Каждое воскресенье в 10:00');
    expect(describeSchedule(draft({ frequency: 'hourly', everyHours: 4, minute: 0 }))).toBe('Каждые 4 ч в :00');
    expect(describeSchedule(draft({ frequency: 'custom', custom: '0 12 1 * *' }))).toBe('По расписанию 0 12 1 * *');
  });
});
