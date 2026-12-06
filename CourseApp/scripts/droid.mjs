// Управление Android-устройством (телефон или эмулятор) через adb: node scripts/droid.mjs <команда> [аргументы]
// Устройство выбирается переменной ANDROID_SERIAL (adb devices), если подключено несколько.
//   shot <файл.png>        снимок экрана
//   labels                 все подписи на экране (text / content-desc) с координатами
//   tap <подпись>          нажать на элемент с такой подписью (точное совпадение, затем начало строки)
//   tapxy <x> <y>          нажать по координатам
//   type <ascii-текст>     ввести текст (adb умеет только латиницу)
//   key <BACK|ENTER|...>   системная кнопка
//   wait <подпись> [сек]   ждать появления подписи
//   gone <подпись> [сек]   ждать исчезновения подписи
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

// adb из Android SDK: ANDROID_HOME, иначе стандартная папка SDK в Windows; переменная ADB — явный путь
const SDK = process.env.ANDROID_HOME ?? join(process.env.LOCALAPPDATA ?? '', 'Android', 'Sdk');
const ADB = process.env.ADB ?? join(SDK, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
const adb = (args, opts = {}) => execFileSync(ADB, args, { maxBuffer: 64 * 1024 * 1024, ...opts });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const decode = (s) =>
  s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#10;/g, '\n').replace(/&apos;/g, "'");

function nodes() {
  let xml = '';
  for (let attempt = 0; attempt < 3 && !xml.includes('<hierarchy'); attempt += 1) {
    try {
      adb(['shell', 'uiautomator', 'dump', '/sdcard/ui.xml'], { stdio: ['ignore', 'ignore', 'ignore'] });
      xml = adb(['exec-out', 'cat', '/sdcard/ui.xml']).toString('utf8');
    } catch {
      xml = '';
    }
  }
  const out = [];
  for (const m of xml.matchAll(/<node [^>]*?text="([^"]*)"[^>]*?class="([^"]*)"[^>]*?content-desc="([^"]*)"[^>]*?bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g)) {
    const [, text, cls, desc, x1, y1, x2, y2] = m;
    const label = decode(desc || text);
    const input = cls.includes('EditText');
    if (!label.trim() && !input) continue;
    out.push({ label, input, text: decode(text), x: Math.round((+x1 + +x2) / 2), y: Math.round((+y1 + +y2) / 2), w: +x2 - +x1, h: +y2 - +y1 });
  }
  return out;
}

const find = (label) => {
  const all = nodes();
  return all.find((n) => n.label === label) ?? all.find((n) => n.label.startsWith(label)) ?? null;
};

const [, , command, ...args] = process.argv;
switch (command) {
  case 'shot':
    writeFileSync(args[0], adb(['exec-out', 'screencap', '-p']));
    console.log('saved', args[0]);
    break;
  case 'labels':
    for (const n of nodes()) console.log(`${n.x},${n.y} [${n.w}x${n.h}] ${n.label.replace(/\n/g, ' ⏎ ').slice(0, 90)}`);
    break;
  case 'tap': {
    const n = find(args.join(' '));
    if (!n) {
      console.error('NOT FOUND:', args.join(' '));
      process.exit(2);
    }
    adb(['shell', 'input', 'tap', String(n.x), String(n.y)]);
    console.log('tapped', n.label.slice(0, 60), n.x, n.y);
    break;
  }
  case 'field': {
    // поле ввода по подписи: сначала EditText с такой подписью, иначе первое поле ниже текста-подписи
    const label = args.join(' ');
    const all = nodes();
    const direct = all.find((n) => n.input && n.label === label);
    const caption = all.find((n) => !n.input && n.label === label);
    const below = caption ? all.filter((n) => n.input && n.y > caption.y).sort((a, b) => a.y - b.y)[0] : null;
    const target = direct ?? below;
    if (!target) {
      console.error('NO FIELD:', label);
      process.exit(2);
    }
    adb(['shell', 'input', 'tap', String(target.x), String(target.y)]);
    console.log('field', label, target.x, target.y);
    break;
  }
  case 'clear':
    adb(['shell', 'input', 'keycombination', 'KEYCODE_CTRL_LEFT', 'KEYCODE_A']);
    adb(['shell', 'input', 'keyevent', 'KEYCODE_DEL']);
    break;
  case 'inputs':
    for (const n of nodes().filter((n) => n.input)) console.log(`${n.x},${n.y} label=${n.label} text=${n.text}`);
    break;
  case 'tapxy':
    adb(['shell', 'input', 'tap', args[0], args[1]]);
    break;
  case 'type':
    adb(['shell', 'input', 'text', args.join(' ').replace(/ /g, '%s')]);
    break;
  case 'key':
    adb(['shell', 'input', 'keyevent', `KEYCODE_${args[0]}`]);
    break;
  case 'wait':
  case 'gone': {
    const label = args[0];
    const deadline = Date.now() + Number(args[1] ?? 30) * 1000;
    for (;;) {
      const present = Boolean(find(label));
      if ((command === 'wait') === present) {
        console.log(command === 'wait' ? 'found' : 'gone', label);
        break;
      }
      if (Date.now() > deadline) {
        console.error('TIMEOUT', command, label);
        process.exit(3);
      }
      await sleep(1000);
    }
    break;
  }
  default:
    console.error('unknown command', command);
    process.exit(1);
}
