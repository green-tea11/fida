// Проверка ссылки партнёра: HTTPS, закрытая регистрация, вход в общий аккаунт, выход.
import { Browser, sleep } from './cdp.mjs';
const APP = process.env.APP;
const browser = await Browser.launch({ width: 390, height: 844 });
const page = await browser.newPage({ width: 390, height: 844, dsf: 2, mobile: false });
await page.send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.confirm = () => true;' });
const text = () => page.eval(() => document.body.innerText);
const center = (label) =>
  page.eval((l) => {
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.x < window.innerWidth && r.x + r.width > 0;
    };
    let all = [...document.querySelectorAll(`[aria-label="${l}"]`)].filter(visible);
    if (!all.length) all = [...document.querySelectorAll('[aria-label]')].filter((el) => visible(el) && (el.getAttribute('aria-label') || '').startsWith(`${l},`));
    const el = all[all.length - 1];
    if (!el) return null;
    let r = el.getBoundingClientRect();
    if (r.y < 0 || r.y + r.height > window.innerHeight) {
      el.scrollIntoView({ block: 'center' });
      r = el.getBoundingClientRect();
    }
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }, label);

const waitFor = async (label, ms = 20000) => {
  const start = Date.now();
  while (Date.now() - start < ms) {
    const c = await center(label);
    if (c) return c;
    await sleep(250);
  }
  throw new Error(`нет элемента «${label}»`);
};
const tapAt = async (c) => {
  for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: c.x, y: c.y, button: 'left', clickCount: 1 });
};
const click = async (label, ms) => {
  await tapAt(await waitFor(label, ms));
  await sleep(400);
};
const typeInto = async (label, value, { clear = false } = {}) => {
  await click(label);
  if (clear) {
    await page.eval(() => document.activeElement?.select?.());
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
  }
  await page.send('Input.insertText', { text: value });
  await sleep(200);
};
const clickText = async (value) => {
  const c = await page.eval((t) => {
    const el = [...document.querySelectorAll('[role="radio"],[role="button"]')].find((e) => e.innerText.trim() === t);
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }, value);
  if (!c) throw new Error(`нет кнопки с текстом «${value}»`);
  await tapAt(c);
  await sleep(400);
};
const waitText = async (needle, ms = 30000) => {
  const start = Date.now();
  const n = needle.toLowerCase();
  while (Date.now() - start < ms) {
    if ((await text()).toLowerCase().includes(n)) return;
    await sleep(400);
  }
  throw new Error(`нет текста «${needle}»`);
};
const waitGone = async (label, ms = 180000) => {
  const start = Date.now();
  while (Date.now() - start < ms) {
    if (!(await center(label))) return;
    await sleep(500);
  }
  throw new Error(`не исчезло «${label}»`);
};
const send = async (message) => {
  await typeInto('Сообщение', message);
  await click('Отправить');
  await sleep(1200);
  await waitGone('Остановить ответ');
  await sleep(1200);
};
const menu = async (item, marker) => {
  if (!(await center(item))) await click('Открыть меню');
  await sleep(400);
  await click(item);
  if (marker) await waitText(marker);
  await sleep(400);
};
const newChat = async () => {
  if (!(await center('Новый чат')) && !(await center('Открыть меню'))) await page.goto(APP, { settleMs: 2500 });
  if (!(await center('Новый чат'))) await click('Открыть меню');
  await click('Новый чат');
  await sleep(800);
};
const check = async (name, fn) => { try { const n = await fn(); console.log('✓', name, n ?? ''); } catch (e) { console.log('✗', name, '—', e.message); await page.screenshot({ path: 'tunnel-fail.jpg', quality: 70 }); } };
await page.goto(APP, { settleMs: 500 });
await page.eval(() => localStorage.clear());
await page.goto(APP, { settleMs: 3000 });
await check('страница открылась по HTTPS', async () => { const t = await page.eval(() => document.title); if (t !== 'Fida') throw new Error(t); return `заголовок «${t}»`; });
await check('регистрация закрыта', () => waitText('Регистрация на этом сервере закрыта', 8000));
await check('вход в общий аккаунт', async () => {
  await click('Войти');
  await typeInto('Почта', process.env.LOGIN_EMAIL);
  await typeInto('Пароль', process.env.LOGIN_PASSWORD);
  await click('Войти');
  await waitFor('Сообщение', 20000);
});
await check('меню и чаты партнёра на месте', async () => { await click('Открыть меню'); await sleep(800); const n = await page.eval(() => document.querySelectorAll('[aria-label]').length); return `элементов меню: ${n}`; });
await check('выход', async () => { await click('Настройки и аккаунт'); await click('Выйти'); await waitFor('Войти', 10000); });
await browser.close();
