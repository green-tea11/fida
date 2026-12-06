import { extractDocumentText } from '../rag/extract';
import { extractTitle, htmlToText } from './html';
import { assertPublicUrl, dnsResolver, type Resolver } from './ssrf';

const MAX_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 5;
export const USER_AGENT = 'Mozilla/5.0 (compatible; FidaAssistant/2.0)';

export interface FetchedPage {
  url: string;
  title: string;
  text: string;
}

async function readCapped(response: Response): Promise<Buffer> {
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    total += value.byteLength;
    if (total > MAX_BYTES) {
      await reader.cancel();
      break;
    }
    parts.push(value);
  }
  return Buffer.concat(parts);
}

async function fetchFollowingSafely(start: URL, resolve: Resolver, signal: AbortSignal): Promise<{ response: Response; url: URL }> {
  let url = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const response = await fetch(url, {
      redirect: 'manual',
      signal,
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,text/plain,application/pdf;q=0.9,*/*;q=0.5' },
    });
    const location = response.headers.get('location');
    if (response.status >= 300 && response.status < 400 && location) {
      url = await assertPublicUrl(new URL(location, url).toString(), resolve);
      continue;
    }
    return { response, url };
  }
  throw new Error('Слишком много перенаправлений');
}

/** Downloads a public web page (SSRF-guarded, 10 s, 2 MB) and returns readable text. */
export async function fetchPage(raw: string, resolve: Resolver = dnsResolver): Promise<FetchedPage> {
  const start = await assertPublicUrl(raw, resolve);
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const { response, url } = await fetchFollowingSafely(start, resolve, signal);
  if (!response.ok) throw new Error(`Страница ответила ошибкой HTTP ${response.status}`);
  const type = (response.headers.get('content-type') ?? '').toLowerCase();
  const body = await readCapped(response);
  if (type.includes('application/pdf')) {
    const text = await extractDocumentText(body, 'page.pdf', 'application/pdf');
    return { url: url.toString(), title: url.toString(), text };
  }
  const raw_ = body.toString('utf8');
  if (type.includes('html') || /^\s*<(!doctype|html)/i.test(raw_)) {
    return { url: url.toString(), title: extractTitle(raw_) ?? url.hostname, text: htmlToText(raw_) };
  }
  if (type.startsWith('text/') || type.includes('json') || type.includes('xml')) {
    return { url: url.toString(), title: url.hostname, text: raw_ };
  }
  // only a well-formed MIME type is named: the header itself is attacker-controlled text
  const mime = /^[a-z0-9.+-]+\/[a-z0-9.+-]+/.exec(type)?.[0];
  throw new Error(mime ? `Не удаётся прочитать содержимое типа ${mime}` : 'Не удаётся прочитать содержимое страницы: неизвестный формат');
}
