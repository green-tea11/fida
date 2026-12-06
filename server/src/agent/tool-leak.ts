/**
 * Local models (qwen2.5 via Ollama) sometimes print a tool call into the reply text, e.g.
 *
 *   CloseOperation:
 *   {"name": "remember", "arguments": {"fact": "…"}}
 *
 * possibly inside a ```json fence or <tool_call>…</tool_call>. Such a block is recognised only at
 * the start of a line, and only when it parses as JSON whose `name` is one of our tools and which
 * has `arguments` (or `parameters`). Everything else, ordinary JSON included, is left alone.
 */

const TOOL_TAG_OPEN = '<tool_call>';
const TOOL_TAG_CLOSE = '</tool_call>';
const FENCE = '```';
/** A held block longer than this is released as is: a leaked call is never that long. */
const MAX_HOLD = 8000;
/** A one-word label line such as `CloseOperation:` in front of the leak. */
const LABEL = /^[\p{L}_][\p{L}\p{N}_]*:[ \t]*$/u;
/** An unfinished last line that may still become such a label. */
const LABEL_PREFIX = /^[\p{L}_][\p{L}\p{N}_]*(:[ \t]*)?$/u;

type Construct = number | 'open' | null;

function skipSpaces(text: string, from: number): number {
  let at = from;
  while (at < text.length && (text[at] === ' ' || text[at] === '\t')) at += 1;
  return at;
}

function skipWhitespace(text: string, from: number): number {
  let at = from;
  while (at < text.length && /\s/.test(text[at]!)) at += 1;
  return at;
}

function lineStarts(text: string, startsAtLine: boolean): number[] {
  const starts = startsAtLine ? [0] : [];
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) starts.push(at + 1);
  return starts;
}

/**
 * Matching `}` for every `{` in one pass (string-aware; a JSON string never spans lines, so the
 * string state resets at each newline). Scanning from every line start instead would be
 * quadratic on hostile output such as thousands of unclosed `{` lines.
 */
function braceMatches(text: string): Map<number, number> {
  const matches = new Map<number, number>();
  const open: number[] = [];
  let inString = false;
  let escaped = false;
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at];
    if (char === '\n') {
      inString = false;
      escaped = false;
    } else if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === '{') open.push(at);
    else if (char === '}') {
      const start = open.pop();
      if (start !== undefined) matches.set(start, at + 1);
    }
  }
  return matches;
}

/** One text under inspection, with the lookups that keep every check linear. */
class Scan {
  private braces: Map<number, number> | null = null;
  private readonly lastFence: number;
  private readonly lastTagClose: number;

  constructor(readonly text: string) {
    this.lastFence = text.lastIndexOf(FENCE);
    this.lastTagClose = text.lastIndexOf(TOOL_TAG_CLOSE);
  }

  objectEnd(start: number): number | null {
    this.braces ??= braceMatches(this.text);
    return this.braces.get(start) ?? null;
  }

  /** Next occurrence of `needle` at or after `from`; a needle that never occurs again costs nothing. */
  next(needle: typeof FENCE | typeof TOOL_TAG_CLOSE, from: number): number {
    const last = needle === FENCE ? this.lastFence : this.lastTagClose;
    return from > last ? -1 : this.text.indexOf(needle, from);
  }
}

function fenceEnd(scan: Scan, start: number): Construct {
  const { text } = scan;
  const lineEnd = text.indexOf('\n', start);
  const info = text.slice(start + FENCE.length, lineEnd === -1 ? undefined : lineEnd).trim().toLowerCase();
  if (lineEnd === -1) return 'json'.startsWith(info) ? 'open' : null;
  if (info !== '' && info !== 'json') return null;
  // ordinary code blocks stream on: only a block whose body is a JSON object is held
  const body = skipWhitespace(text, lineEnd + 1);
  if (body === text.length) return 'open';
  if (text[body] !== '{') return null;
  const close = scan.next(FENCE, lineEnd + 1);
  return close === -1 ? 'open' : close + FENCE.length;
}

/**
 * What starts at `at`: a complete candidate block (its end index), a block that is not finished
 * yet ('open'), or nothing that could be a leaked call (null).
 */
function constructAt(scan: Scan, at: number): Construct {
  const { text } = scan;
  const rest = text.slice(at, at + TOOL_TAG_OPEN.length);
  let found: Construct = null;
  if (text[at] === '{') found = scan.objectEnd(at) ?? 'open';
  else if (text.startsWith(FENCE, at)) found = fenceEnd(scan, at);
  else if (text.startsWith(TOOL_TAG_OPEN, at)) {
    const close = scan.next(TOOL_TAG_CLOSE, at);
    found = close === -1 ? 'open' : close + TOOL_TAG_CLOSE.length;
  } else if (rest.length > 0 && at + rest.length === text.length && (FENCE.startsWith(rest) || TOOL_TAG_OPEN.startsWith(rest))) {
    found = 'open';
  }
  return found === 'open' && text.length - at > MAX_HOLD ? null : found;
}

function isToolCallJson(raw: string, names: ReadonlySet<string>): boolean {
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
    const record = value as Record<string, unknown>;
    return typeof record.name === 'string' && names.has(record.name) && ('arguments' in record || 'parameters' in record);
  } catch {
    return false;
  }
}

function isLeak(block: string, names: ReadonlySet<string>): boolean {
  if (block.startsWith(TOOL_TAG_OPEN)) return isToolCallJson(block.slice(TOOL_TAG_OPEN.length, -TOOL_TAG_CLOSE.length).trim(), names);
  if (block.startsWith(FENCE)) return isToolCallJson(block.slice(block.indexOf('\n') + 1, -FENCE.length).trim(), names);
  return isToolCallJson(block, names);
}

interface Candidate {
  /** Where the block (or its label line) begins. */
  at: number;
  found: Construct;
  /** The label line is complete but the block after it has not started yet. */
  waiting: boolean;
}

function candidateAt(scan: Scan, lineStart: number): Candidate {
  const { text } = scan;
  const pos = skipSpaces(text, lineStart);
  const lineEnd = text.indexOf('\n', pos);
  if (lineEnd === -1 || !LABEL.test(text.slice(pos, lineEnd))) return { at: pos, found: constructAt(scan, pos), waiting: false };
  const next = skipWhitespace(text, lineEnd);
  return { at: next, found: next === text.length ? 'open' : constructAt(scan, next), waiting: next === text.length };
}

/** Index from which the text must be held back: an unfinished line or block that may still be a leak. */
function holdIndex(text: string, startsAtLine: boolean): number {
  const scan = new Scan(text);
  let cursor = 0;
  for (const start of lineStarts(text, startsAtLine)) {
    if (start < cursor) continue;
    const pos = skipSpaces(text, start);
    if (!text.includes('\n', pos) && pos < text.length && LABEL_PREFIX.test(text.slice(pos))) return start;
    const candidate = candidateAt(scan, start);
    if (candidate.found === 'open' || candidate.waiting) return start;
    if (typeof candidate.found === 'number') cursor = candidate.found;
  }
  return text.length;
}

interface Removal {
  text: string;
  removed: boolean;
  /** The text ended with a removed block: whitespace that follows it may still arrive. */
  trailing: boolean;
}

function removeLeaks(text: string, startsAtLine: boolean, names: ReadonlySet<string>): Removal {
  const scan = new Scan(text);
  let out = '';
  let cursor = 0;
  let removed = false;
  for (const start of lineStarts(text, startsAtLine)) {
    if (start < cursor) continue;
    const candidate = candidateAt(scan, start);
    if (typeof candidate.found !== 'number') continue;
    if (isLeak(text.slice(candidate.at, candidate.found), names)) {
      out += text.slice(cursor, start);
      cursor = skipWhitespace(text, candidate.found);
      removed = true;
    } else {
      out += text.slice(cursor, candidate.found);
      cursor = candidate.found;
    }
  }
  return { text: out + text.slice(cursor), removed, trailing: removed && cursor === text.length };
}

/** Removes leaked tool calls from a finished reply. */
export function stripToolCallLeaks(text: string, names: ReadonlySet<string>): string {
  const { text: clean, removed } = removeLeaks(text, true, names);
  return removed ? clean.replace(/\n{3,}/g, '\n\n').trim() : text;
}

/**
 * The streaming variant: `push` returns the part of the deltas that is safe to show now. Only a
 * line that may still turn into a leaked call is held back (usually a few characters), so normal
 * text keeps streaming; `flush` releases whatever is left at the end of a model step.
 */
export class ToolLeakFilter {
  private held = '';
  private atLineStart = true;
  /** A block was just removed: drop the blank lines that followed it. */
  private afterRemoval = false;

  constructor(private readonly names: ReadonlySet<string>) {}

  push(delta: string): string {
    this.held += delta;
    return this.release(holdIndex(this.held, this.atLineStart));
  }

  flush(): string {
    return this.release(this.held.length);
  }

  private release(upTo: number): string {
    if (upTo === 0) return '';
    const chunk = this.held.slice(0, upTo);
    const { text, trailing } = removeLeaks(chunk, this.atLineStart, this.names);
    // holdIndex only stops at line starts, so whatever stays held begins a line
    this.atLineStart = upTo < this.held.length || chunk.endsWith('\n');
    this.held = this.held.slice(upTo);
    const out = this.afterRemoval ? text.replace(/^\s+/, '') : text;
    if (out) this.afterRemoval = false;
    if (trailing) this.afterRemoval = true;
    return out;
  }
}
