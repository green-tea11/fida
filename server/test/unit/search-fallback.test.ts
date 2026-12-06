import { describe, expect, it } from 'vitest';
import { nameOnlyQuery } from '../../src/agent/tools/web';

const hit = (title: string, url: string) => ({ title, url, snippet: '' });

describe('nameOnlyQuery', () => {
  it('retries with the bare name when extra words drowned it (the «Tanbala новый проект» case)', () => {
    const results = [hit('Новый танцевальный проект Tablao Flamenco', 'https://rolld.ru/event'), hit('Tanbaly - Wikipedia', 'https://en.wikipedia.org/wiki/Tanbaly')];
    expect(nameOnlyQuery('Tanbala новый проект', results)).toBe('Tanbala');
  });

  it('does not retry when the name is already in the results', () => {
    expect(nameOnlyQuery('Tanbala новый проект', [hit('Tanbala — RFID-метки', 'https://tanbala.kz/')])).toBeNull();
  });

  it('does not retry plain questions without a name, or a query that is only the name', () => {
    expect(nameOnlyQuery('новости ИИ за неделю', [hit('x', 'https://a.ru')])).toBeNull();
    expect(nameOnlyQuery('tanbala', [hit('x', 'https://a.ru')])).toBeNull();
  });

  it('keeps a domain the user typed', () => {
    expect(nameOnlyQuery('сайт tanbala.kz отзывы', [hit('Отзывы', 'https://otzovik.com')])).toBe('tanbala.kz');
  });
});
