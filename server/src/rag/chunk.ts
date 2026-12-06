export interface ChunkOptions {
  size: number;
  overlap: number;
}

const DEFAULTS: ChunkOptions = { size: 1200, overlap: 200 };

interface Unit {
  text: string;
  /** Separator placed before this unit when it joins the previous one. */
  sep: string;
}

export function normalizeText(text: string): string {
  return text
    .replace(/^﻿/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\t\f\v ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function splitSentences(paragraph: string): string[] {
  return paragraph.split(/(?<=[.!?…])\s+(?=[\p{Lu}\d«"(\[])/u).filter(Boolean);
}

/** Splits text that has no sentence breaks at word boundaries. */
function hardSplit(text: string, size: number): string[] {
  const pieces: string[] = [];
  let rest = text;
  while (rest.length > size) {
    const cut = rest.lastIndexOf(' ', size);
    const at = cut > size * 0.5 ? cut : size;
    pieces.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) pieces.push(rest);
  return pieces;
}

function toUnits(text: string, size: number): Unit[] {
  return normalizeText(text)
    .split('\n\n')
    .filter((paragraph) => paragraph.trim().length > 0)
    .flatMap((paragraph) => {
      if (paragraph.length <= size) return [{ text: paragraph, sep: '\n\n' }];
      const sentences = splitSentences(paragraph).flatMap((sentence) =>
        sentence.length <= size ? [sentence] : hardSplit(sentence, size),
      );
      return sentences.map((sentence, index) => ({ text: sentence, sep: index === 0 ? '\n\n' : ' ' }));
    });
}

/** The last ~`overlap` characters of a chunk, starting at a word boundary. */
function tail(chunk: string, overlap: number): string {
  if (overlap <= 0 || chunk.length <= overlap) return overlap > 0 ? chunk : '';
  const slice = chunk.slice(-overlap);
  const space = slice.search(/\s/);
  return space >= 0 ? slice.slice(space + 1) : slice;
}

/**
 * Splits text into overlapping chunks of about `size` characters, preferring paragraph and
 * sentence boundaries, so each chunk is a readable passage for retrieval.
 */
export function chunkText(text: string, options: Partial<ChunkOptions> = {}): string[] {
  const { size, overlap } = { ...DEFAULTS, ...options };
  const units = toUnits(text, size);
  const chunks: string[] = [];
  let current = '';
  units.forEach((unit) => {
    if (!current) {
      current = unit.text;
      return;
    }
    const joined = `${current}${unit.sep}${unit.text}`;
    if (joined.length <= size) {
      current = joined;
      return;
    }
    chunks.push(current);
    const carried = tail(current, overlap);
    const withOverlap = carried ? `${carried}${unit.sep}${unit.text}` : unit.text;
    current = withOverlap.length <= size ? withOverlap : unit.text;
  });
  if (current) chunks.push(current);
  return chunks;
}
