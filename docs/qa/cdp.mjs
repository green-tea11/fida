// Помощник Chrome DevTools Protocol (Browser, sleep) для сценариев проверки и снимков.
// Путь задаётся переменной CDP_HELPER; по умолчанию — навык design-taste-frontend в ~/.claude.
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const helper = process.env.CDP_HELPER ?? join(homedir(), '.claude/skills/design-taste-frontend/scripts/lib/cdp.mjs');

export const { Browser, sleep } = await import(pathToFileURL(helper).href);
