import { afterEach, describe, expect, it, vi } from 'vitest';
import { duckDuckGoSearch, parseDuckResults, unwrapDuckLink } from '../../src/web/duckduckgo';
import { fetchPage } from '../../src/web/fetch-page';
import { decodeEntities, extractTitle, htmlToText } from '../../src/web/html';
import { assertPublicUrl, isPrivateAddress, type Resolver } from '../../src/web/ssrf';

const publicResolver: Resolver = async () => ['93.184.216.34'];
const privateResolver: Resolver = async () => ['10.0.0.5'];

function response(body: string | Uint8Array, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  return new Response(body, { status: init.status ?? 200, headers: init.headers ?? {} });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('SSRF guard', () => {
  it('classifies private and public addresses', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fd00::1', 'fe80::1', 'ff02::1', '::ffff:127.0.0.1', 'garbage']) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
    for (const ip of ['8.8.8.8', '93.184.216.34', '2001:4860:4860::8888', '::ffff:8.8.8.8']) {
      expect(isPrivateAddress(ip), ip).toBe(false);
    }
  });

  it('rejects unsafe URLs before any request is made', async () => {
    await expect(assertPublicUrl('not a url', publicResolver)).rejects.toThrow('Некорректная ссылка');
    await expect(assertPublicUrl('file:///etc/passwd', publicResolver)).rejects.toThrow(/http/);
    await expect(assertPublicUrl('http://user:pw@example.com', publicResolver)).rejects.toThrow(/логином/);
    await expect(assertPublicUrl('http://localhost:8787', publicResolver)).rejects.toThrow();
    await expect(assertPublicUrl('http://127.0.0.1/', publicResolver)).rejects.toThrow();
    await expect(assertPublicUrl('http://[::1]/', publicResolver)).rejects.toThrow();
    await expect(assertPublicUrl('http://intranet.example', privateResolver)).rejects.toThrow();
    await expect(assertPublicUrl('https://example.com/a', publicResolver)).resolves.toBeInstanceOf(URL);
  });
});

describe('HTML helpers', () => {
  it('decodes entities, finds titles and extracts readable text', () => {
    expect(decodeEntities('&laquo;A&raquo; &amp; &#1046; &#x416; &unknown;')).toBe('«A» & Ж Ж &unknown;');
    expect(extractTitle('<title> Привет &mdash; мир </title>')).toBe('Привет — мир');
    expect(extractTitle('<p>no title</p>')).toBeNull();
    const html = '<nav>menu</nav><h1>Заголовок</h1><p>Текст<br>строка</p><ul><li>один</li><li>два</li></ul><!-- c --><style>p{}</style>';
    expect(htmlToText(html)).toBe('Заголовок\n\nТекст\nстрока\n\n• один\n\n• два');
  });
});

describe('DuckDuckGo search', () => {
  const page = `
    <div class="result results_links web-result">
      <a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fnationalbank.kz%2Frates&amp;rut=x">Курсы &amp; валюты</a>
      <a class="result__snippet" href="#">Официальный <b>курс</b> тенге</a>
    </div>
    <div class="result results_links web-result">
      <a class="result__a" href="https://duckduckgo.com/y.js?ad=1">Реклама</a>
    </div>
    <div class="result web-result">
      <a class="result__a" href="https://example.org/page">Второй</a>
    </div>`;

  it('parses results, unwraps redirect links and skips ads', () => {
    expect(parseDuckResults(page)).toEqual([
      { title: 'Курсы & валюты', url: 'https://nationalbank.kz/rates', snippet: 'Официальный курс тенге' },
      { title: 'Второй', url: 'https://example.org/page', snippet: '' },
    ]);
    expect(parseDuckResults(page, 1)).toHaveLength(1);
    expect(unwrapDuckLink('javascript:alert(1)')).toBeNull();
  });

  it('queries the HTML endpoint and reports HTTP errors', async () => {
    const fetchMock = vi.fn(async () => response(page));
    vi.stubGlobal('fetch', fetchMock);
    const results = await duckDuckGoSearch('курс тенге');
    expect(results[0]!.url).toBe('https://nationalbank.kz/rates');
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain('q=%D0%BA%D1%83%D1%80%D1%81');
    vi.stubGlobal('fetch', vi.fn(async () => response('busy', { status: 503 })));
    await expect(duckDuckGoSearch('x')).rejects.toThrow('HTTP 503');
  });
});

describe('fetchPage', () => {
  it('reads HTML pages and follows safe redirects', async () => {
    const fetchMock = vi.fn(async (url: URL | string) => {
      if (String(url) === 'https://example.com/old') return response('', { status: 301, headers: { location: '/new' } });
      return response('<html><title>Новая</title><p>Содержимое</p></html>', { headers: { 'content-type': 'text/html; charset=utf-8' } });
    });
    vi.stubGlobal('fetch', fetchMock);
    const page = await fetchPage('https://example.com/old', publicResolver);
    expect(page).toEqual({ url: 'https://example.com/new', title: 'Новая', text: 'Новая Содержимое' });
  });

  it('blocks redirects into the private network', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response('', { status: 302, headers: { location: 'http://127.0.0.1/admin' } })));
    await expect(fetchPage('https://example.com/', publicResolver)).rejects.toThrow();
  });

  it('returns plain text, rejects binaries and HTTP errors', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response('{"a":1}', { headers: { 'content-type': 'application/json' } })));
    expect((await fetchPage('https://api.example.com/x', publicResolver)).text).toBe('{"a":1}');
    vi.stubGlobal('fetch', vi.fn(async () => response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png' } })));
    await expect(fetchPage('https://example.com/i.png', publicResolver)).rejects.toThrow('image/png');
    vi.stubGlobal('fetch', vi.fn(async () => response('nope', { status: 404 })));
    await expect(fetchPage('https://example.com/404', publicResolver)).rejects.toThrow('HTTP 404');
  });

  it('caps very large pages at 2 MB', async () => {
    const big = `<html><p>${'а'.repeat(1_500_000)}</p></html>`;
    vi.stubGlobal('fetch', vi.fn(async () => response(big, { headers: { 'content-type': 'text/html' } })));
    const page = await fetchPage('https://example.com/big', publicResolver);
    expect(Buffer.byteLength(page.text)).toBeLessThanOrEqual(2 * 1024 * 1024);
  });
});
