import { describe, expect, it } from 'vitest';
import { fixReplyStart, ReplyStartFixer } from '../../src/agent/reply-start';

const stream = (chunks: string[]): { pieces: string[]; text: string } => {
  const fixer = new ReplyStartFixer();
  const pieces = chunks.map((chunk) => fixer.push(chunk));
  pieces.push(fixer.flush());
  return { pieces, text: pieces.join('') };
};

describe('fixReplyStart', () => {
  it('repairs the garbled «Почему-то» qwen sometimes starts with', () => {
    expect(fixReplyStart('Почемучто я ещё не знаю твоего расписания.')).toBe('Почему-то я ещё не знаю твоего расписания.');
  });

  it('drops a stray «Почемучка» and capitalises what follows', () => {
    expect(fixReplyStart('Почемучка, вот что я нашёл')).toBe('Вот что я нашёл');
    expect(fixReplyStart('Почемучка… У вас предзащита 14 мая')).toBe('У вас предзащита 14 мая');
  });

  it('leaves ordinary answers alone', () => {
    expect(fixReplyStart('Почему небо голубое? Из-за рассеяния.')).toBe('Почему небо голубое? Из-за рассеяния.');
    expect(fixReplyStart('Гибридный поиск — это…')).toBe('Гибридный поиск — это…');
    expect(fixReplyStart('')).toBe('');
  });
});

describe('ReplyStartFixer', () => {
  it('fixes the word even when it arrives in pieces', () => {
    expect(stream(['Поче', 'мучто я', ' знаю']).text).toBe('Почему-то я знаю');
  });

  it('streams a normal reply without holding it back', () => {
    const { pieces } = stream(['Привет', ' мир']);
    expect(pieces[0]).toBe('Привет');
    expect(pieces[1]).toBe(' мир');
  });

  it('holds only while the start can still become the garbled word', () => {
    const { pieces, text } = stream(['Почему', ' так?']);
    expect(pieces[0]).toBe('');
    expect(text).toBe('Почему так?');
  });

  it('releases a short held start on flush', () => {
    expect(stream(['Поч']).text).toBe('Поч');
  });
});
