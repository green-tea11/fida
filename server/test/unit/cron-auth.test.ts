import { describe, expect, it } from 'vitest';
import { hashPassword, passwordProblem, verifyPassword } from '../../src/auth/password';
import { bearerToken, generateToken, hashToken, UrlSigner } from '../../src/auth/tokens';
import { describeCron, nextRunAt, plural, validateCron } from '../../src/scheduler/cron';
import { formatDateTime, isValidTimezone, parseJson, truncate } from '../../src/util/common';

const NOW = new Date('2026-12-03T04:00:00.000Z');

describe('cron schedules', () => {
  it('describes common schedules in Russian', () => {
    expect(describeCron('0 9 * * *')).toBe('Каждый день в 09:00');
    expect(describeCron('30 8 * * 1-5')).toBe('По будням в 08:30');
    expect(describeCron('0 12 * * 0,6')).toBe('По выходным в 12:00');
    expect(describeCron('0 10 * * 1')).toBe('По понедельникам в 10:00');
    expect(describeCron('0 10 * * 1,3')).toBe('По понедельникам и средам в 10:00');
    expect(describeCron('0 9 15 * *')).toBe('Ежемесячно, 15-го числа в 09:00');
    expect(describeCron('*/30 * * * *')).toBe('Каждые 30 минут');
    expect(describeCron('0 * * * *')).toBe('Каждый час');
    expect(describeCron('15 * * * *')).toBe('Каждый час в 15 мин.');
    expect(describeCron('0 */2 * * *')).toBe('Каждые 2 часа');
    expect(describeCron('0 9 1 1 *')).toBe('По расписанию: 0 9 1 1 *');
    expect(describeCron('bad')).toBe('По расписанию: bad');
  });

  it('declines Russian plurals', () => {
    expect([1, 2, 5, 11, 21, 22, 25].map((n) => plural(n, 'минута', 'минуты', 'минут'))).toEqual([
      'минута', 'минуты', 'минут', 'минут', 'минута', 'минуты', 'минут',
    ]);
  });

  it('validates cron fields, frequency and timezone', () => {
    const ok = validateCron('0 9 * * *', 'Asia/Almaty', NOW);
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.nextRun.toISOString()).toBe('2026-12-04T04:00:00.000Z');
    expect(validateCron('0 9 * *', 'UTC', NOW)).toMatchObject({ ok: false, message: expect.stringContaining('5 полей') });
    expect(validateCron('*/10 * * * *', 'UTC', NOW)).toMatchObject({ ok: false });
    expect(validateCron('*/15 * * * *', 'UTC', NOW).ok).toBe(true);
    expect(validateCron('99 9 * * *', 'UTC', NOW)).toMatchObject({ ok: false, message: 'Некорректное расписание' });
    expect(validateCron('0 0 30 2 *', 'UTC', NOW).ok).toBe(false);
  });

  it('computes the next run or null for invalid input', () => {
    expect(nextRunAt('0 9 * * *', 'UTC', NOW)?.toISOString()).toBe('2026-12-03T09:00:00.000Z');
    expect(nextRunAt('nonsense', 'UTC', NOW)).toBeNull();
  });
});

describe('passwords and tokens', () => {
  it('hashes and verifies passwords with scrypt', async () => {
    const hash = await hashPassword('secret123');
    expect(hash.startsWith('scrypt$')).toBe(true);
    expect(await verifyPassword('secret123', hash)).toBe(true);
    expect(await verifyPassword('secret124', hash)).toBe(false);
    expect(await verifyPassword('secret123', 'garbage')).toBe(false);
    expect(await hashPassword('secret123')).not.toBe(hash);
  });

  it('explains weak passwords', () => {
    expect(passwordProblem('abc1')).toMatch(/8/);
    expect(passwordProblem('abcdefgh')).toMatch(/цифр/);
    expect(passwordProblem('12345678')).toMatch(/букв/);
    expect(passwordProblem('x'.repeat(201) + '1')).toBeTruthy();
    expect(passwordProblem('пароль123')).toBeNull();
  });

  it('generates opaque tokens and hashes them', () => {
    const token = generateToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(hashToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(bearerToken(`Bearer ${token}`)).toBe(token);
    expect(bearerToken('Basic abc')).toBeNull();
    expect(bearerToken(undefined)).toBeNull();
  });

  it('signs file URLs that expire and resist tampering', () => {
    const signer = new UrlSigner('a-very-long-secret-for-tests-only');
    const url = signer.fileUrl('file-1', NOW);
    const params = new URL(url, 'http://x').searchParams;
    const exp = Number(params.get('exp'));
    const sig = params.get('sig')!;
    expect(signer.verify('file-1', exp, sig, NOW)).toBe(true);
    expect(signer.verify('file-2', exp, sig, NOW)).toBe(false);
    expect(signer.verify('file-1', exp + 1, sig, NOW)).toBe(false);
    expect(signer.verify('file-1', exp, sig, new Date((exp + 1) * 1000))).toBe(false);
    expect(new UrlSigner('another-long-secret-value-0000').verify('file-1', exp, sig, NOW)).toBe(false);
  });
});

describe('common utilities', () => {
  it('truncates, parses JSON safely and formats dates', () => {
    expect(truncate('  много   пробелов  ', 100)).toBe('много пробелов');
    expect(truncate('abcdef', 4)).toBe('abc…');
    expect(parseJson('{"a":1}', {})).toEqual({ a: 1 });
    expect(parseJson('{oops', { b: 2 })).toEqual({ b: 2 });
    expect(parseJson(null, [])).toEqual([]);
    expect(formatDateTime(NOW, 'Asia/Almaty')).toContain('2026');
    expect(isValidTimezone('Europe/Moscow')).toBe(true);
    expect(isValidTimezone('Nowhere/City')).toBe(false);
  });
});
