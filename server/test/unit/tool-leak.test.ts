import { describe, expect, it } from 'vitest';
import { runAgent, type AgentEvent, type AgentRun } from '../../src/agent/agent';
import { stripToolCallLeaks, ToolLeakFilter } from '../../src/agent/tool-leak';
import type { AgentTool } from '../../src/agent/tools';
import { call, FakeProvider, silentLogger, text } from '../helpers/fakes';

const NAMES = new Set(['remember', 'schedule_task', 'web_search']);
const LEAK = '{"name": "remember", "arguments": {"fact": "Пишет диплом про мобильного ИИ-ассистента"}}';
const REPORTED = `CloseOperation:\n${LEAK}\n\nХорошо, я уже помню об этом...`;

/** Feeds text through the streaming filter in chunks of the given sizes (cycled). */
function stream(input: string, sizes: number[]): { early: string; all: string } {
  const filter = new ToolLeakFilter(NAMES);
  let out = '';
  let index = 0;
  for (let at = 0; at < input.length; index += 1) {
    const size = sizes[index % sizes.length]!;
    out += filter.push(input.slice(at, at + size));
    at += size;
  }
  return { early: out, all: out + filter.flush() };
}

describe('stripToolCallLeaks', () => {
  it('removes the leaked call reported from Ollama, with its one-word label', () => {
    expect(stripToolCallLeaks(REPORTED, NAMES)).toBe('Хорошо, я уже помню об этом...');
  });

  it('removes leaks wrapped in a json fence or <tool_call> tags, also in the middle of a reply', () => {
    expect(stripToolCallLeaks(`Сохраняю.\n\n\`\`\`json\n${LEAK}\n\`\`\`\n\nГотово.`, NAMES)).toBe('Сохраняю.\n\nГотово.');
    expect(stripToolCallLeaks(`<tool_call>\n${LEAK}\n</tool_call>\nГотово.`, NAMES)).toBe('Готово.');
    expect(stripToolCallLeaks(`Сохраняю.\n  ${LEAK}\nГотово.`, NAMES)).toBe('Сохраняю.\nГотово.');
  });

  it('stays linear on hostile, never-closed input', () => {
    // the old per-line rescan took ~1.4 s to strip the first input; linear code needs ~10 ms
    for (const hostile of ['{\n'.repeat(25_000), '```json\n{\n'.repeat(6_000), '<tool_call>\n'.repeat(5_000)]) {
      let started = performance.now();
      expect(stripToolCallLeaks(hostile, NAMES)).toBe(hostile);
      expect(performance.now() - started).toBeLessThan(250);
      started = performance.now();
      expect(stream(hostile, [64]).all).toBe(hostile);
      expect(performance.now() - started).toBeLessThan(1500);
    }
  });

  it('keeps ordinary JSON, code and labels that are not tool calls', () => {
    const samples = [
      'Пример:\n{"name": "Анна", "arguments": []}',
      'Ответ:\n```json\n{"name": "remember"}\n```',
      '```python\nprint({"name": "remember", "arguments": {}})\n```',
      'Итог:\nвсё готово',
      'Вызов {"name": "remember", "arguments": {}} внутри строки остаётся.',
    ];
    for (const sample of samples) expect(stripToolCallLeaks(sample, NAMES)).toBe(sample);
  });
});

describe('ToolLeakFilter', () => {
  it('drops a leak split across arbitrary chunks', () => {
    for (const sizes of [[1], [2, 5], [3, 1, 7], [1000]]) {
      const { all } = stream(REPORTED, sizes);
      expect(all).not.toContain('arguments');
      expect(all).not.toContain('CloseOperation');
      expect(all.trim()).toBe('Хорошо, я уже помню об этом...');
    }
  });

  it('streams ordinary text and code without waiting for the end', () => {
    const { early, all } = stream('Привет! Сегодня в Алматы солнечно, около +5.', [1]);
    expect(all).toBe('Привет! Сегодня в Алматы солнечно, около +5.');
    expect(early.length).toBeGreaterThan(30);
    const code = '```\nconst answer = 42;\nconsole.info(answer);\n```';
    expect(stream(code, [1]).early.length).toBeGreaterThan(30);
  });

  it('releases held text that turns out not to be a leak', () => {
    const { all } = stream('Итог:\n{"name": "Анна"}\nКонец', [2]);
    expect(all).toBe('Итог:\n{"name": "Анна"}\nКонец');
    expect(stream('{"незакрытый": 1', [3]).all).toBe('{"незакрытый": 1');
  });
});

describe('agent loop', () => {
  it('never shows a leaked tool call in deltas or in the final text', async () => {
    const remember: AgentTool = {
      name: 'remember',
      spec: { name: 'remember', description: 'remember', parameters: { type: 'object', properties: {} } },
      label: () => 'Запоминаю',
      run: async () => ({ output: 'Сохранено' }),
    };
    const provider = new FakeProvider([call('remember', { fact: 'Пишет диплом' }), text(REPORTED)]);
    const events: AgentEvent[] = [];
    const controller = new AbortController();
    const run: AgentRun = {
      provider,
      instructions: 'test',
      transcript: [{ type: 'user', text: 'Я пишу диплом', images: [] }],
      tools: [remember],
      hostedWebSearch: false,
      force: null,
      restrictPages: false,
      context: { userId: 'u', chatId: 'c', projectId: null, scope: { kind: 'all' }, timezone: 'UTC', signal: controller.signal },
      emit: (event) => events.push(event),
      logger: silentLogger,
    };
    const result = await runAgent(run);
    expect(result.text).toBe('Хорошо, я уже помню об этом...');
    const streamed = events.flatMap((event) => (event.type === 'delta' ? [event.text] : [])).join('');
    expect(streamed).not.toContain('arguments');
    expect(streamed.trim()).toBe(result.text);
  });
});
