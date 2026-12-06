const MAX_TERMS = 16;

const CYRILLIC_WORD = /^[а-яё]+$/;
/** Letters that usually end an inflection (case/number/gender endings). */
const INFLECTION_LETTERS = new Set([...'аяуюыиеёоэйьмх']);
const LONG_ENDINGS = ['ами', 'ями'];
const MIN_STEM = 3;

/** Strips up to `max` trailing inflection letters, keeping at least MIN_STEM letters. */
function stripInflection(word: string, max: number): string {
  let end = word.length;
  while (word.length - end < max && end > MIN_STEM && INFLECTION_LETTERS.has(word[end - 1] as string)) end -= 1;
  return word.slice(0, end);
}

/**
 * Light Russian stemmer: 4–5-letter words lose one trailing vowel/soft sign («папку», «папки» → «папк»),
 * longer ones lose up to two inflection letters («предзащиту» → «предзащи», «договоре» → «договор»).
 * Other scripts (Latin terms, numbers) keep the previous crude rule: long words lose two letters.
 */
function stem(token: string): string {
  if (token.length < 4) return token;
  if (!CYRILLIC_WORD.test(token)) return token.length >= 6 ? token.slice(0, -2) : token;
  if (token.length <= 5) return stripInflection(token, 1);
  const ending = LONG_ENDINGS.find((suffix) => token.endsWith(suffix));
  return ending ? token.slice(0, -ending.length) : stripInflection(token, 2);
}

/** A prefix term for words of 4+ letters (the stem matches all their forms), an exact term for shorter ones. */
function toTerm(token: string): string {
  return token.length >= 4 ? `"${stem(token)}"*` : `"${token}"`;
}

/**
 * Words that say nothing about the topic of a past conversation («о чём мы говорили про…»).
 * Chat search and document search both drop them (document search keeps them if nothing else is left).
 */
export const CONVERSATION_STOP_WORDS: ReadonlySet<string> = new Set([
  'мы', 'вы', 'ты', 'он', 'она', 'они', 'мне', 'меня', 'нам', 'нас', 'тебе', 'тебя', 'мой', 'моя', 'мои', 'наш', 'наши',
  'что', 'чём', 'чем', 'как', 'про', 'для', 'это', 'эту', 'этот', 'эти', 'того', 'тот', 'так', 'там', 'тут', 'где', 'когда',
  'или', 'ещё', 'еще', 'уже', 'был', 'была', 'было', 'были', 'есть', 'все', 'всё', 'весь', 'вот', 'да', 'нет', 'не', 'ли',
  'бы', 'же', 'по', 'на', 'за', 'из', 'от', 'до', 'со', 'во', 'об', 'обо', 'при', 'над', 'под', 'раз', 'прошлый', 'прошлом',
  'прошлой', 'прошлого', 'говорили', 'говорил', 'говорила', 'обсуждали', 'обсуждал', 'обсуждала', 'писал', 'писала',
  'спрашивал', 'спрашивала', 'разговор', 'разговоре', 'разговора', 'чат', 'чате', 'чата', 'помнишь', 'напомни',
  'вчера', 'сегодня', 'недавно', 'давай', 'продолжим', 'тогда',
]);

/**
 * Turns free user text into a safe FTS5 MATCH expression (OR of quoted terms).
 * Returns null when the text has no searchable words.
 */
export function buildFtsQuery(text: string, stopWords: ReadonlySet<string> = new Set()): string | null {
  const unique = searchTerms(text, stopWords);
  if (unique.length === 0) return null;
  return [...new Set(unique.map(toTerm))].join(' OR ');
}

/** Distinct lower-case words of a query, at least two characters long, minus stop words. */
export function searchTerms(text: string, stopWords: ReadonlySet<string> = new Set()): string[] {
  const tokens = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return [...new Set(tokens.filter((token) => token.length >= 2 && !stopWords.has(token)))].slice(0, MAX_TERMS);
}

/**
 * Document search query: stop words are dropped, but a question made only of them
 * («что это?») is kept as is rather than turned into nothing.
 */
export function buildDocumentFtsQuery(text: string): string | null {
  return buildFtsQuery(text, CONVERSATION_STOP_WORDS) ?? buildFtsQuery(text);
}

/** The prefix the FTS query matches for a word (same stem as `toTerm`). */
export function termStem(token: string): string {
  return token.length >= 4 ? stem(token) : token;
}
