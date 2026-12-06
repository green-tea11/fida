// Полная проверка веб-версии Fida: сценарий пользователя от регистрации до удаления аккаунта.
// Каждый шаг — отдельная проверка; при сбое снимок экрана и продолжение со следующего шага.
// APP=http://localhost:8792 FAKE_AUDIO=voice.wav node qa.mjs <папка отчёта>
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Browser, sleep } from './cdp.mjs';

const APP = process.env.APP ?? 'http://localhost:8792';
const SERVER_LOG = process.env.SERVER_LOG;
const DOC = process.env.DOC;
const out = process.argv[2] ?? 'qa-report';
mkdirSync(out, { recursive: true });
const W = 390;
const H = 844;
const fake = process.env.FAKE_AUDIO;
const browser = await Browser.launch({
  width: W,
  height: H,
  extraArgs: fake ? ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${fake}`] : [],
});
const page = await browser.newPage({ width: W, height: H, dsf: 2, mobile: false });
await page.send('Page.enable');
await page.send('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Almaty' });
// window.confirm/alert на вебе — принимаем, как нажал бы пользователь
// подтверждения window.confirm — «ОК», как нажал бы пользователь (CDP-помощник иначе отвечает «Отмена»)
await page.send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.confirm = () => true; window.alert = () => {};' });
process.on('unhandledRejection', (e) => console.log('  (необработанная ошибка теста:', e?.message, ')'));
const errors = [];
browser.on(page.sessionId, 'Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description?.slice(0, 200) ?? 'exception'));

const log = (...a) => console.log(...a);
const shot = async (name) => page.screenshot({ path: join(out, `${name}.jpg`), quality: 75 });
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
const countSpeak = () => (SERVER_LOG ? (readFileSync(SERVER_LOG, 'utf8').match(/"url":"\/api\/voice\/speak","statusCode":200/g) ?? []).length : 0);
async function chooseFile(trigger, path) {
  await page.send('Page.setInterceptFileChooserDialog', { enabled: true });
  const opened = new Promise((resolve) => {
    const off = browser.on(page.sessionId, 'Page.fileChooserOpened', (p) => {
      off();
      resolve(p);
    });
  });
  await trigger();
  const chooser = await Promise.race([opened, sleep(8000).then(() => null)]);
  if (!chooser) throw new Error('не открылся выбор файла');
  await page.send('DOM.setFileInputFiles', { files: [path], backendNodeId: chooser.backendNodeId });
}

const results = [];
async function step(name, fn) {
  const t0 = Date.now();
  try {
    const note = await fn();
    results.push({ name, ok: true, note: note ?? '', s: ((Date.now() - t0) / 1000).toFixed(1) });
    log('✓', name, note ? `— ${note}` : '');
  } catch (error) {
    results.push({ name, ok: false, note: error.message, s: ((Date.now() - t0) / 1000).toFixed(1) });
    log('✗', name, '—', error.message);
    await shot(`fail-${results.length}`);
    await page.goto(APP, { settleMs: 2500 }); // назад на главный экран, сеанс сохраняется
  }
}
const assert = (ok, message) => {
  if (!ok) throw new Error(message);
};

const email = `qa-${Date.now()}@fida.local`;
const password = 'qa-pass-2026';

await page.goto(APP, { settleMs: 500 });
await page.eval(() => localStorage.clear());
await page.goto(APP, { settleMs: 2500 });

await step('Регистрация: проверка пустой формы', async () => {
  await click('Создать аккаунт');
  await waitFor('Имя');
  await click('Создать аккаунт');
  await waitText('Проверьте адрес почты', 5000);
});
await step('Регистрация нового пользователя', async () => {
  await typeInto('Имя', 'Тестировщик');
  await typeInto('Почта', email);
  await typeInto('Пароль', password);
  await click('Создать аккаунт');
  await waitFor('Сообщение', 20000);
  await waitText('Чем помочь');
});
await step('Чат: ответ потоком и название чата', async () => {
  await send('Привет! Ответь одним предложением: что ты умеешь?');
  const t = await text();
  assert(!t.includes('Ответ оборвался'), 'ответ оборвался');
  await sleep(2500);
  const header = await page.eval(() => document.title);
  assert(!/Новый чат/.test(header), `название чата не появилось (${header})`);
  return `вкладка: «${header}»`;
});
await step('Чат: Markdown-список', async () => {
  await send('Перечисли три планеты Солнечной системы нумерованным списком, без пояснений.');
  const n = await page.eval(() => document.querySelectorAll('ol li, [role="listitem"]').length);
  const t = await text();
  assert(/Марс|Земля|Венера|Юпитер|Меркурий|Сатурн/.test(t), 'нет планет в ответе');
  return `элементов списка в разметке: ${n}`;
});
await step('Озвучка ответа голосом сервера', async () => {
  const before = countSpeak();
  await click('Прочитать вслух');
  const start = Date.now();
  while (countSpeak() === before && Date.now() - start < 20000) await sleep(500);
  assert(!SERVER_LOG || countSpeak() > before, 'сервер не синтезировал речь');
  await sleep(1500);
  if (await center('Остановить чтение')) await click('Остановить чтение');
  return SERVER_LOG ? 'POST /api/voice/speak → 200' : 'без проверки по логу';
});
await step('Повтор ответа («Ответить заново»)', async () => {
  const before = await page.eval(() => document.querySelectorAll('[aria-label="Копировать"]').length);
  await click('Ответить заново');
  await sleep(1500);
  await waitGone('Остановить ответ');
  await sleep(800);
  const after = await page.eval(() => document.querySelectorAll('[aria-label="Копировать"]').length);
  assert(after === before, `ответов было ${before}, стало ${after}`);
});
await step('Остановка ответа («Стоп»)', async () => {
  await typeInto('Сообщение', 'Напиши длинный рассказ про осень, слов на 400.');
  await click('Отправить');
  await sleep(3000);
  await click('Остановить ответ');
  await sleep(1500);
  await waitText('остановлен', 8000);
});
await step('Поиск в интернете с источниками', async () => {
  await newChat();
  await click('Поиск');
  await send('Найди в интернете: какая столица Казахстана? Ответь одной фразой.');
  const t = await text();
  assert(/Астан/i.test(t), 'нет «Астана» в ответе');
  const src = await page.eval(() => [...document.querySelectorAll('[aria-label^="Источник 1:"]')].map((e) => e.getAttribute('aria-label'))[0] ?? null);
  assert(Boolean(src), 'нет карточки источника');
  return src;
});
await step('Генерация изображения', async () => {
  await newChat();
  await click('Картинка');
  const before = await page.eval(() => document.querySelectorAll('img').length);
  await send('Нарисуй минималистичную иконку: белый круг на чёрном фоне.');
  await sleep(2000);
  const after = await page.eval(() => document.querySelectorAll('img').length);
  assert(after > before, 'изображение не появилось');
});
await step('Документ во вложении', async () => {
  await newChat();
  await click('Прикрепить');
  await sleep(600);
  await chooseFile(() => click('Файл'), DOC);
  await waitText('demo-guide', 20000);
  await sleep(2500);
  await send('О чём прикреплённый файл? Ответь одним предложением.');
  const t = await text();
  assert(/предзащит|диплом/i.test(t), 'ответ не по файлу');
});
await step('Картинка из буфера (Ctrl+V) и зрение модели', async () => {
  await newChat();
  await click('Сообщение');
  await page.eval(async () => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const g = c.getContext('2d');
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, 256, 256);
    g.fillStyle = '#e01010';
    g.fillRect(48, 48, 160, 160);
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    const data = new DataTransfer();
    data.items.add(new File([blob], 'square.png', { type: 'image/png' }));
    (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }));
  });
  await waitFor('Убрать square.png', 10000);
  await sleep(2500);
  await send('Какого цвета квадрат на картинке? Ответь одним словом.');
  const t = await text();
  assert(/красн/i.test(t), 'модель не назвала цвет');
});
await step('Действия с чатом: переименовать, закрепить, найти, удалить', async () => {
  await click('Действия с чатом');
  await click('Переименовать');
  await typeInto('Название чата', 'QA проверочный чат', { clear: true });
  await click('Сохранить');
  await sleep(800);
  await waitText('QA проверочный чат', 5000);
  await click('Действия с чатом');
  await click('Закрепить');
  await sleep(800);
  await click('Открыть меню');
  await typeInto('Поиск по чатам', 'проверочный');
  await sleep(1500);
  await waitText('QA проверочный чат', 8000);
  await click('Очистить поиск');
  await click('QA проверочный чат');
  await sleep(800);
  await click('Действия с чатом');
  await click('Удалить');
  await sleep(1200);
  const t = await text();
  assert(!t.includes('QA проверочный чат'), 'чат не удалён');
});
await step('Память: запоминание из чата', async () => {
  await newChat();
  await send('Запомни: мой любимый цвет — бирюзовый.');
  await menu('Память', 'Ассистент сам запоминает');
  await waitText('бирюзов', 5000);
});
await step('Память: факт вручную и удаление', async () => {
  await typeInto('Новый факт', 'Учусь в колледже ЦАТЭК');
  await click('Запомнить');
  await waitText('ЦАТЭК', 5000);
  const before = await page.eval(() => document.querySelectorAll('[aria-label="Забыть"]').length);
  await click('Забыть');
  await sleep(1200);
  const after = await page.eval(() => document.querySelectorAll('[aria-label="Забыть"]').length);
  assert(after === before - 1, `фактов было ${before}, стало ${after}`);
  await click('Назад');
});
await step('Память используется в ответе', async () => {
  await newChat();
  await send('Какой мой любимый цвет? Ответь одним словом.');
  assert(/бирюз/i.test(await text()), 'ассистент не вспомнил');
});
await step('Библиотека: загрузка, индексация, проверка поиска', async () => {
  await menu('Библиотека', 'Загрузить документы');
  await chooseFile(() => click('Загрузить документы'), DOC);
  await waitText('КБ · 1 фрагмент', 60000);
  await typeInto('Запрос к базе знаний', 'предзащита');
  await click('Найти');
  await waitText('фрагмент 1', 20000);
  await click('Назад');
});
await step('Ответ по документам со ссылкой на источник', async () => {
  await newChat();
  await send('Что приносят на предзащиту? Посмотри в моих документах.');
  assert(/пояснительн|презентац/i.test(await text()), 'ответ не по документу');
  assert(Boolean(await center('Источник 1: demo-guide.txt')), 'нет источника-документа');
});
await step('Задачи: создание «По будням», запуск сейчас, выключение, удаление', async () => {
  await menu('Задачи', 'Агент выполняет задачи');
  await click('Новая задача');
  await waitText('Расписание');
  await typeInto('Название', 'QA задача');
  await typeInto('Что сделать', 'Ответь одним словом: готово.');
  await clickText('По будням');
  await sleep(300);
  await click('Создать задачу');
  await waitText('Запуски', 20000);
  await waitText('будн', 3000);
  await click('Запустить сейчас');
  await waitText('готово', 90000);
  await click('Изменить задачу');
  await click('Задача включена');
  await click('Сохранить');
  await sleep(1200);
  await waitText('на паузе', 8000);
  await click('Изменить задачу');
  await click('Удалить задачу');
  await sleep(1500);
  await waitText('Задач пока нет', 8000);
  assert(!(await center('Удалить задачу')), 'редактор задачи остался открытым после удаления');
  await click('Назад');
});
await step('Проект с инструкцией для ассистента', async () => {
  await menu('Проекты', 'Проект собирает');
  await click('Новый проект');
  await typeInto('Название', 'QA проект');
  await typeInto('Инструкции для ассистента', 'В конце каждого ответа ставь слово ФИДА заглавными буквами.');
  await click('Создать проект');
  await sleep(1500);
  await click('Новый чат в проекте');
  await sleep(800);
  await send('Скажи привет.');
  assert(/ФИДА/.test(await text()), 'инструкция проекта не применилась');
  await menu('Проекты', 'QA проект');
  await click('QA проект');
  await sleep(800);
  await click('Изменить проект');
  await sleep(600);
  await click('Удалить проект');
  await sleep(1500);
  await waitText('Проектов пока нет', 8000);
  assert(!(await center('Удалить проект')), 'редактор проекта остался открытым после удаления');
  await click('Назад');
});
await step('Голосовой режим: запись, распознавание, ответ', async () => {
  assert(Boolean(fake), 'не задан FAKE_AUDIO');
  await newChat();
  await click('Голосовой режим');
  await sleep(1500);
  await click('Говорить');
  await waitText('Слушаю', 10000);
  await sleep(4500);
  await click('Закончить реплику');
  await waitText('«', 30000);
  await waitText('Отвечаю', 60000);
  await click('Завершить');
  await sleep(1000);
});
await step('Настройки: смена имени и выход', async () => {
  await click('Открыть меню');
  await click('Настройки и аккаунт');
  await waitText('Удалить аккаунт');
  await typeInto('Имя', 'Тестировщик QA', { clear: true });
  await click('Сохранить');
  await waitText('Тестировщик QA', 5000);
  await click('Выйти');
  await sleep(1500);
  await waitFor('Войти', 10000);
});
await step('Вход с неверным паролем', async () => {
  await click('Войти');
  await typeInto('Почта', email);
  await typeInto('Пароль', 'wrong-pass-1');
  await click('Войти');
  await waitText('Неверный email или пароль', 10000);
});
await step('Вход с верным паролем', async () => {
  await typeInto('Пароль', password, { clear: true });
  await click('Войти');
  await waitFor('Сообщение', 15000);
});
await step('Широкий экран 1440 px: меню закреплено слева', async () => {
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(1500);
  await shot('desktop-1440');
  assert(Boolean(await center('Поиск по чатам')), 'меню не видно на широком экране');
  await page.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await sleep(1000);
});
await step('Удаление аккаунта и проверка, что вход больше невозможен', async () => {
  await click('Открыть меню');
  await click('Настройки и аккаунт');
  await waitText('Удалить аккаунт');
  await click('Удалить аккаунт');
  await sleep(600);
  await typeInto('Пароль', password);
  await click('Удалить аккаунт');
  await waitFor('Войти', 15000);
  const res = await fetch(new URL('/api/auth/login', APP), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
  assert(res.status === 401, `вход после удаления: ${res.status}`);
});

await browser.close();
const passed = results.filter((r) => r.ok).length;
const report = [`# Проверка веб-версии: ${passed} из ${results.length}`, '', '| # | Проверка | Результат | с |', '|---|---|---|---|', ...results.map((r, i) => `| ${i + 1} | ${r.name} | ${r.ok ? 'пройдено' : 'НЕ ПРОЙДЕНО'}${r.note ? ` — ${r.note}` : ''} | ${r.s} |`), '', errors.length ? `Исключения JS: ${errors.slice(0, 5).join(' / ')}` : 'Исключений JS не было.'];
writeFileSync(join(out, 'report.md'), report.join('\n'));
log(`\nИтог: ${passed} из ${results.length}`);
if (errors.length) log('исключения JS:', errors.slice(0, 5));
