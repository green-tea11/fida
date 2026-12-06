// Проверка задач по расписанию на живом сервере: запуск по cron без кнопки, выключенная задача,
// проверки cron, запуск вручную, отметка «новое», задача из чата, переживание перезапуска.
// node cron-test.mjs create   — создать задачи (state.json)
// node cron-test.mjs check    — дождаться запусков и проверить результаты
import { readFileSync, writeFileSync } from 'node:fs';

const S = process.env.SERVER ?? 'http://localhost:8792';
const STATE = new URL('./state.json', import.meta.url);
const TZ = 'Asia/Almaty';
const log = (...a) => console.log(...a);
const fail = [];
const expect = (ok, what) => {
  log(ok ? '  ✓' : '  ✗', what);
  if (!ok) fail.push(what);
};

async function api(path, { method = 'GET', body, token } = {}) {
  const res = await fetch(S + path, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, json };
}

/** Время «через n минут» в часовом поясе Алматы — для cron «M H * * *». */
function almatyIn(minutes) {
  const at = new Date(Date.now() + minutes * 60_000);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  return { h: Number(parts.hour), m: Number(parts.minute), at: new Date(at.setSeconds(0, 0)) };
}

async function sendChat(token, text) {
  const chat = (await api('/api/chats', { method: 'POST', token, body: {} })).json.data;
  const res = await fetch(`${S}/api/chats/${chat.id}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ text }),
  });
  const body = await res.text();
  const done = body.split('\n\n').find((b) => b.startsWith('event: done'));
  return { chat, reply: done ? JSON.parse(done.split('\n')[1].slice(6)).message.content : body.slice(-300) };
}

async function create() {
  const email = `cron-${Date.now()}@fida.local`;
  const reg = await api('/api/auth/register', { method: 'POST', body: { name: 'Проверка', email, password: 'cron-test-42' } });
  const token = reg.json.data.token;
  log('пользователь', email);

  log('Проверки расписания при создании:');
  const base = { title: 'x', prompt: 'x', timezone: TZ, webSearch: false };
  expect((await api('/api/tasks', { method: 'POST', token, body: { ...base, cron: '*/5 * * * *' } })).status === 400, 'чаще раза в 15 минут — отказ 400');
  expect((await api('/api/tasks', { method: 'POST', token, body: { ...base, cron: 'каждый день' } })).status === 400, 'неверный cron — отказ 400');
  expect((await api('/api/tasks', { method: 'POST', token, body: { ...base, cron: '0 9 * * *', timezone: 'Mars/Olympus' } })).status === 400, 'неизвестный часовой пояс — отказ 400');

  const a = almatyIn(3);
  const prompt = 'Ответь одной фразой: какой сегодня день недели и сколько сейчас времени в Алматы.';
  const taskA = (await api('/api/tasks', { method: 'POST', token, body: { title: 'Проверка расписания', prompt, cron: `${a.m} ${a.h} * * *`, timezone: TZ, webSearch: false } })).json.data;
  const taskB = (await api('/api/tasks', { method: 'POST', token, body: { title: 'Выключенная задача', prompt, cron: `${a.m} ${a.h} * * *`, timezone: TZ, webSearch: false, enabled: false } })).json.data;
  const c = almatyIn(5);
  const taskC = (await api('/api/tasks', { method: 'POST', token, body: { title: 'После перезапуска', prompt: 'Ответь одним словом: «работаю».', cron: `${c.m} ${c.h} * * *`, timezone: TZ, webSearch: false } })).json.data;
  log(`задача A: cron «${taskA.cron}», следующий запуск ${taskA.nextRunAt}`);
  log(`задача B (выключена): ${taskB.enabled === false ? 'выключена' : 'ВКЛЮЧЕНА'}`);
  log(`задача C: cron «${taskC.cron}» — проверка после перезапуска сервера`);

  log('Задача из чата (инструмент schedule_task):');
  const { reply } = await sendChat(token, 'Каждый день в 21:15 присылай мне одну короткую мотивационную цитату.');
  log('  ответ агента:', reply.replace(/\s+/g, ' ').slice(0, 160));
  const tasks = (await api('/api/tasks', { token })).json.data;
  const fromChat = tasks.find((t) => t.cron === '15 21 * * *');
  expect(Boolean(fromChat), `агент создал задачу «15 21 * * *» (${fromChat?.title ?? 'нет'}; пояс ${fromChat?.timezone ?? '—'})`);

  writeFileSync(STATE, JSON.stringify({ token, a: taskA.id, b: taskB.id, c: taskC.id, aAt: a.at, cAt: c.at }));
  log(`ждать запуска A в ${a.at.toISOString()} и C в ${c.at.toISOString()}`);
  if (fail.length) process.exitCode = 1;
}

async function waitRun(token, id, deadline) {
  while (Date.now() < deadline) {
    const { json } = await api(`/api/tasks/${id}`, { token });
    const run = json.data.runs?.[0];
    if (run && run.status !== 'running') return { task: json.data.task, run };
    await new Promise((r) => setTimeout(r, 4000));
  }
  return { task: null, run: null };
}

async function check() {
  const st = JSON.parse(readFileSync(STATE, 'utf8'));
  const { token } = st;
  for (const [key, label] of [['a', 'A (по расписанию)'], ['c', 'C (после перезапуска)']]) {
    const fireAt = new Date(st[`${key}At`]).getTime();
    log(`Задача ${label}:`);
    const { task, run } = await waitRun(token, st[key], fireAt + 150_000);
    expect(Boolean(run), 'запустилась сама, без кнопки');
    if (!run) continue;
    const delay = (new Date(run.startedAt).getTime() - fireAt) / 1000;
    expect(delay >= -1 && delay < 30, `время запуска совпало с расписанием (задержка ${delay.toFixed(1)} с)`);
    expect(run.status === 'success', `результат: ${run.status}${run.error ? ` (${run.error})` : ''}`);
    log('  ответ:', (run.output ?? '').replace(/\s+/g, ' ').slice(0, 140));
    const chats = (await api('/api/chats', { token })).json.data;
    const list = chats.chats ?? chats;
    const chat = list.find((c) => c.id === task.chatId);
    expect(Boolean(chat) && chat.kind === 'task' && chat.unread === true, 'в чате задачи результат с отметкой «новое»');
    if (key === 'a') {
      await api(`/api/tasks/${st.a}/read`, { method: 'POST', token });
      const again = ((await api('/api/chats', { token })).json.data.chats ?? (await api('/api/chats', { token })).json.data).find((c) => c.id === task.chatId);
      expect(again?.unread === false, 'после просмотра отметка «новое» снимается');
    }
  }
  log('Выключенная задача B:');
  const b = (await api(`/api/tasks/${st.b}`, { token })).json.data;
  expect((b.runs ?? []).length === 0, 'не запускалась');

  log('Запуск вручную («Запустить сейчас»):');
  const manual = await api(`/api/tasks/${st.b}/run`, { method: 'POST', token });
  expect(manual.status === 202, `ответ 202 (${manual.status})`);
  const { run } = await waitRun(token, st.b, Date.now() + 120_000);
  expect(run?.status === 'success', `выполнена: ${run?.status}`);
  if (fail.length) process.exitCode = 1;
  log(fail.length ? `ОШИБОК: ${fail.length}` : 'всё в порядке');
}

await (process.argv[2] === 'check' ? check() : create());
