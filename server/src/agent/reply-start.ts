/**
 * qwen2.5 via Ollama, when tools are attached, sometimes starts a reply with a garbled
 * «Почему-то»: «Почемучто я ещё не знаю…», or with a stray «Почемучка». Only the very start of a
 * model step is checked, and only for these exact words; everything else passes through untouched.
 */
const GARBLED_WORDS = ['почемучто', 'почемучка'] as const;
const GARBLED_START = /^(\s*)(почемучто|почемучка)([,.!:;…]*)(\s*)/iu;

const capitalize = (text: string): string => (text ? text.charAt(0).toLocaleUpperCase('ru-RU') + text.slice(1) : text);

export function fixReplyStart(text: string): string {
  const match = GARBLED_START.exec(text);
  if (!match) return text;
  const [whole, lead = '', word = ''] = match;
  const rest = text.slice(whole.length);
  return word.toLowerCase() === 'почемучто' ? `${lead}Почему-то ${rest}` : `${lead}${capitalize(rest)}`;
}

/** Could the start of the reply still turn out to be one of the garbled words? */
function mayBecomeGarbled(start: string): boolean {
  const lower = start.toLowerCase();
  return GARBLED_WORDS.some((word) => word.startsWith(lower));
}

/** Streaming variant: holds back only the first few characters while they may still be the garbled word. */
export class ReplyStartFixer {
  private held = '';
  private decided = false;

  push(delta: string): string {
    if (this.decided) return delta;
    this.held += delta;
    const start = this.held.trimStart();
    if (start && mayBecomeGarbled(start)) return '';
    if (!start) return '';
    return this.release();
  }

  flush(): string {
    return this.decided ? '' : this.release();
  }

  private release(): string {
    this.decided = true;
    const out = fixReplyStart(this.held);
    this.held = '';
    return out;
  }
}
