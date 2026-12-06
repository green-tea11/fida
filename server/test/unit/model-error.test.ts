import { describe, expect, it } from 'vitest';
import { modelErrorMessage } from '../../src/agent/model-error';

const withStatus = (status: number, message: string): Error => Object.assign(new Error(message), { status });

describe('modelErrorMessage', () => {
  it('tells how to start Ollama when it cannot be reached', () => {
    const text = modelErrorMessage(new Error('Connection error.'), { provider: 'ollama', model: 'qwen2.5:14b' });
    expect(text).toMatch(/Ollama/);
    expect(text).toMatch(/ollama serve/);
    expect(modelErrorMessage(new TypeError('fetch failed'), { provider: 'ollama', model: 'x' })).toMatch(/ollama serve/);
  });

  it('asks to check the internet when OpenAI cannot be reached', () => {
    expect(modelErrorMessage(new Error('Connection error.'), { provider: 'openai', model: 'gpt' })).toMatch(/интернет/);
  });

  it('names the model to pull when Ollama does not have it', () => {
    const error = withStatus(404, 'model "qwen2.5:14b" not found, try pulling it first');
    expect(modelErrorMessage(error, { provider: 'ollama', model: 'qwen2.5:14b' })).toContain('ollama pull qwen2.5:14b');
  });

  it('points at the API key and at the balance for OpenAI account errors', () => {
    expect(modelErrorMessage(withStatus(401, 'Incorrect API key provided'), { provider: 'openai', model: 'gpt' })).toContain('OPENAI_API_KEY');
    expect(modelErrorMessage(withStatus(429, 'You exceeded your current quota'), { provider: 'openai', model: 'gpt' })).toMatch(/лимит|баланс/);
  });

  it('explains OpenRouter account problems: key, balance, unknown model, no connection', () => {
    const router = { provider: 'openrouter', model: 'deepseek/deepseek-v4.1-flash' };
    expect(modelErrorMessage(withStatus(401, 'No auth credentials found'), router)).toContain('OPENROUTER_API_KEY');
    expect(modelErrorMessage(withStatus(402, 'Insufficient credits'), router)).toMatch(/баланс/);
    expect(modelErrorMessage(withStatus(404, 'No endpoints found'), router)).toContain('OPENROUTER_CHAT_MODEL');
    expect(modelErrorMessage(new Error('Connection error.'), router)).toMatch(/OpenRouter.*интернет/);
  });

  it('keeps the original text for anything else', () => {
    expect(modelErrorMessage(new Error('что-то странное'), { provider: 'openai', model: 'gpt' })).toBe('Модель не ответила: что-то странное');
    expect(modelErrorMessage('строка', { provider: 'ollama', model: 'x' })).toMatch(/^Модель не ответила/);
  });
});
