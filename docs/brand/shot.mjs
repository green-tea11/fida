// Снимок превью логотипа в PNG (безголовый Chrome).
import { pathToFileURL, fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const here = dirname(fileURLToPath(import.meta.url));
const { Browser, sleep } = await import('../qa/cdp.mjs');
const browser = await Browser.launch({ width: 1100, height: 1400 });
try {
  const page = await browser.newPage({ width: 1100, height: 1400, dsf: 1.5, mobile: false });
  await page.goto(pathToFileURL(join(here, 'preview.html')).href, { settleMs: 500 });
  await sleep(300);
  await page.screenshot({ path: join(here, 'preview.png'), format: 'png', fullPage: true });
  console.log('preview.png');
} finally {
  await browser.close();
}
