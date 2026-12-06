import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type OpenAI from 'openai';
import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../../src/config';
import { convertVoice } from '../../src/media/audio';
import { resolveFfmpeg, runFfmpeg } from '../../src/media/video';
import { createAiServices } from '../../src/llm/factory';
import { createOpenRouterAudio, createOpenRouterImages } from '../../src/llm/openrouter';
import { splitForSpeech } from '../../src/llm/openrouter-speech';

const completions = (reply: unknown) => {
  const create = vi.fn(async () => reply);
  return { client: { chat: { completions: { create } } } as unknown as OpenAI, create };
};

describe('OpenRouter speech recognition', () => {
  it('converts phone and browser recordings to mp3 and asks an audio model for a verbatim transcript', async () => {
    const { client, create } = completions({ choices: [{ message: { content: ' Когда у меня предзащита? ' } }] });
    const convert = vi.fn(async () => ({ audio: Buffer.from('mp3-bytes'), silent: false }));
    const audio = createOpenRouterAudio({ client, model: 'xiaomi/mimo', convert });
    expect(audio.speak).toBeNull();

    expect(await audio.transcribe(Buffer.from('m4a'), 'voice.m4a', 'audio/m4a')).toBe('Когда у меня предзащита?');
    expect(convert).toHaveBeenCalledWith(Buffer.from('m4a'), 'm4a');
    const params = (create.mock.calls[0] as unknown[])[0] as { model: string; messages: { content: unknown }[]; reasoning: unknown };
    expect(params.model).toBe('xiaomi/mimo');
    expect(params.reasoning).toEqual({ enabled: false });
    expect(params.messages[1]!.content).toEqual([
      { type: 'input_audio', input_audio: { data: Buffer.from('mp3-bytes').toString('base64'), format: 'mp3' } },
    ]);
  });

  it('sends wav and mp3 as they are', async () => {
    const { client, create } = completions({ choices: [{ message: { content: 'Привет' } }] });
    const convert = vi.fn(async () => ({ audio: Buffer.from('never'), silent: false }));
    await createOpenRouterAudio({ client, model: 'm', convert }).transcribe(Buffer.from('wav'), 'clip.wav', 'audio/wav');
    expect(convert).not.toHaveBeenCalled();
    const params = (create.mock.calls[0] as unknown[])[0] as { messages: { content: { input_audio: { format: string } }[] }[] };
    expect(params.messages[1]!.content[0]!.input_audio.format).toBe('wav');
  });
});

describe('silence and filler', () => {
  it('does not send a silent recording to the model at all', async () => {
    const { client, create } = completions({ choices: [{ message: { content: 'не должно вызываться' } }] });
    const convert = vi.fn(async () => ({ audio: Buffer.from('mp3'), silent: true }));
    expect(await createOpenRouterAudio({ client, model: 'm', convert }).transcribe(Buffer.from('m4a'), 'voice.m4a', 'audio/m4a')).toBe('');
    expect(create).not.toHaveBeenCalled();
  });

  it('treats a bare interjection the model invents from noise as nothing heard', async () => {
    const heard = async (content: string) => {
      const { client } = completions({ choices: [{ message: { content } }] });
      const convert = async () => ({ audio: Buffer.from('mp3'), silent: false });
      return createOpenRouterAudio({ client, model: 'm', convert }).transcribe(Buffer.from('m4a'), 'voice.m4a', 'audio/m4a');
    };
    expect(await heard('嗯。')).toBe('');
    expect(await heard(' Мм... ')).toBe('');
    expect(await heard('Э-э')).toBe('');
    expect(await heard('Hmm.')).toBe('');
    expect(await heard('Да.')).toBe('Да.');
    expect(await heard('Мне нужна помощь')).toBe('Мне нужна помощь');
  });

  it('asks the model to mark a recording without speech instead of inventing a phrase, and reads the mark as silence', async () => {
    const { client, create } = completions({ choices: [{ message: { content: '[нет речи]' } }] });
    const convert = async () => ({ audio: Buffer.from('mp3'), silent: false });
    const audio = createOpenRouterAudio({ client, model: 'm', convert });
    expect(await audio.transcribe(Buffer.from('m4a'), 'voice.m4a', 'audio/m4a')).toBe('');
    const params = (create.mock.calls[0] as unknown[])[0] as { messages: { content: string }[] };
    expect(params.messages[0]!.content).toContain('[нет речи]');
    expect(params.messages[0]!.content).toContain('русский');
  });

  it('accepts the mark however the model decorates it', async () => {
    const heard = async (content: string) => {
      const { client } = completions({ choices: [{ message: { content } }] });
      const convert = async () => ({ audio: Buffer.from('mp3'), silent: false });
      return createOpenRouterAudio({ client, model: 'm', convert }).transcribe(Buffer.from('m4a'), 'voice.m4a', 'audio/m4a');
    };
    expect(await heard(' [Нет речи]. ')).toBe('');
    expect(await heard('нет речи')).toBe('');
    expect(await heard('Нет речи у меня, есть вопрос')).toBe('Нет речи у меня, есть вопрос');
  });
});

describe('OpenRouter images', () => {
  it('asks an image model for one picture in the right proportions', async () => {
    const jpeg = Buffer.from('jpeg-bytes');
    const { client, create } = completions({
      choices: [{ message: { content: '', images: [{ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${jpeg.toString('base64')}` } }] } }],
    });
    const images = createOpenRouterImages(client, 'google/flash-image');
    expect(await images.generate('обложка', '1536x1024')).toEqual({ data: jpeg, mime: 'image/jpeg' });
    expect((create.mock.calls[0] as unknown[])[0]).toMatchObject({
      model: 'google/flash-image',
      modalities: ['image', 'text'],
      image_config: { aspect_ratio: '3:2' },
    });
  });

  it('fails clearly when the model returns no picture', async () => {
    const { client } = completions({ choices: [{ message: { content: 'Не могу нарисовать' } }] });
    await expect(createOpenRouterImages(client, 'm').generate('x', '1024x1024')).rejects.toThrow(/изображени/);
  });
});

describe('OpenRouter speech synthesis', () => {
  const speechClient = (body: Buffer) => {
    const create = vi.fn(async () => new Response(body, { headers: { 'content-type': 'audio/mpeg' } }));
    return { client: { audio: { speech: { create } } } as unknown as OpenAI, create };
  };
  const convert = async () => ({ audio: Buffer.from('mp3'), silent: false });

  it('reads the answer aloud with a speech model in mp3, in the configured voice', async () => {
    const mp3 = Buffer.from('mp3-bytes');
    const { client, create } = speechClient(mp3);
    const audio = createOpenRouterAudio({ client, model: 'm', convert, speech: { model: 'microsoft/mai-voice', voice: 'ru-RU-Masha' } });
    expect(await audio.speak?.('Привет, это Fida')).toEqual(mp3);
    expect(create).toHaveBeenCalledWith({ model: 'microsoft/mai-voice', input: 'Привет, это Fida', voice: 'ru-RU-Masha', response_format: 'mp3' });
  });

  it('uses the voice the app asks for, when it asks', async () => {
    const { client, create } = speechClient(Buffer.from('x'));
    await createOpenRouterAudio({ client, model: 'm', convert, speech: { model: 's', voice: 'ru-RU-Masha' } }).speak?.('Да', 'ru-RU-Lev');
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ voice: 'ru-RU-Lev' }));
  });

  it('fails clearly when the speech model returns no sound', async () => {
    const { client } = speechClient(Buffer.alloc(0));
    const audio = createOpenRouterAudio({ client, model: 'm', convert, speech: { model: 's', voice: 'v' } });
    await expect(audio.speak?.('Да')).rejects.toThrow(/синтез/i);
  });

  it('reads a long answer in parts at sentence ends and joins the sound in order (speech models cap one request)', async () => {
    const create = vi.fn(async (params: { input: string }) => new Response(Buffer.from(`[${params.input.length}]`)));
    const client = { audio: { speech: { create } } } as unknown as OpenAI;
    const sentence = 'Обычно нужно принести распечатанную пояснительную записку и отзыв руководителя. ';
    const text = sentence.repeat(12).trim();
    const audio = await createOpenRouterAudio({ client, model: 'm', convert, speech: { model: 's', voice: 'v' } }).speak?.(text);
    const parts = create.mock.calls.map((call) => (call[0] as { input: string }).input);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((part) => part.length <= 400 && /[.!?…]$/.test(part))).toBe(true);
    expect(parts.join(' ')).toBe(text);
    expect(audio?.toString()).toBe(parts.map((part) => `[${part.length}]`).join(''));
  });

  it('drops the metadata tag of every part but the first, so the joined sound has no noise inside', async () => {
    // ID3v2 header: «ID3», version, flags, syncsafe size 4 — then 4 bytes of tag, then the sound
    const tagged = (sound: string) => Buffer.concat([Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 4]), Buffer.from('TAG!'), Buffer.from(sound)]);
    let call = 0;
    const create = vi.fn(async () => new Response(tagged(`<${(call += 1)}>`)));
    const client = { audio: { speech: { create } } } as unknown as OpenAI;
    const text = 'Первое длинное предложение для озвучки. '.repeat(20).trim();
    const audio = await createOpenRouterAudio({ client, model: 'm', convert, speech: { model: 's', voice: 'v' } }).speak?.(text);
    expect(create.mock.calls.length).toBeGreaterThan(1);
    expect(audio?.toString('latin1').match(/TAG!/g)).toHaveLength(1);
    expect(audio?.toString('latin1')).toMatch(/^ID3/);
  });

  it('leaves speech to the phone when no speech model is configured', () => {
    const { client } = speechClient(Buffer.from('x'));
    expect(createOpenRouterAudio({ client, model: 'm', convert }).speak).toBeNull();
  });
});

describe('splitting text for speech', () => {
  it('keeps a short answer whole', () => {
    expect(splitForSpeech('Привет! Как дела?', 400)).toEqual(['Привет! Как дела?']);
  });

  it('packs whole sentences into parts no longer than the limit', () => {
    const parts = splitForSpeech('Первое предложение. Второе предложение! Третье? Четвёртое…', 40);
    expect(parts).toEqual(['Первое предложение. Второе предложение!', 'Третье? Четвёртое…']);
  });

  it('breaks an endless sentence at commas, then at spaces, never mid-word', () => {
    const long = Array.from({ length: 30 }, (_, i) => `слово${i}`).join(' ');
    const parts = splitForSpeech(`${long}, хвост`, 60);
    expect(parts.every((part) => part.length <= 60)).toBe(true);
    expect(parts.join(' ')).toBe(`${long}, хвост`);
  });
});

describe('OpenRouter services from configuration', () => {
  it('turns on voice only with ffmpeg and lets images be switched off', () => {
    const withFfmpeg = createAiServices(loadConfig({ OPENROUTER_API_KEY: 'sk-or-test' }), { ffmpeg: '/usr/bin/ffmpeg' });
    expect(withFfmpeg.audio).not.toBeNull();
    expect(withFfmpeg.audio?.speak).toBeTypeOf('function');
    expect(withFfmpeg.images).not.toBeNull();
    expect(createAiServices(loadConfig({ OPENROUTER_API_KEY: 'sk-or-test' })).audio).toBeNull();
    expect(createAiServices(loadConfig({ OPENROUTER_API_KEY: 'sk-or-test', OPENROUTER_IMAGE_MODEL: 'off' })).images).toBeNull();
  });

  it('lets the server voice be switched off, leaving the phone voice', () => {
    const config = loadConfig({ OPENROUTER_API_KEY: 'sk-or-test', OPENROUTER_SPEECH_MODEL: 'off' });
    expect(config.openrouterSpeechModel).toBeNull();
    expect(createAiServices(config, { ffmpeg: '/usr/bin/ffmpeg' }).audio?.speak).toBeNull();
  });

  it('speaks Russian with a native voice by default', () => {
    const config = loadConfig({ OPENROUTER_API_KEY: 'sk-or-test' });
    expect(config.openrouterSpeechModel).toBe('microsoft/mai-voice-2.1-flash');
    expect(config.openrouterSpeechVoice).toMatch(/^ru-RU-/);
  });
});

describe('recording conversion', () => {
  it('turns a recording into mp3 with ffmpeg', async () => {
    const ffmpeg = await resolveFfmpeg(null);
    if (!ffmpeg) return; // ffmpeg is bundled; without it voice is simply switched off
    const dir = mkdtempSync(path.join(tmpdir(), 'fida-audio-test-'));
    try {
      const wav = path.join(dir, 'tone.wav');
      const made = await runFfmpeg(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-y', wav]);
      expect(made.code).toBe(0);
      const tone = await convertVoice(ffmpeg, readFileSync(wav), 'wav');
      const mp3 = tone.audio;
      const id3 = mp3.subarray(0, 3).toString('latin1') === 'ID3';
      const frame = mp3[0] === 0xff && ((mp3[1] ?? 0) & 0xe0) === 0xe0;
      expect(id3 || frame).toBe(true);
      expect(tone.silent).toBe(false);

      const quiet = path.join(dir, 'quiet.wav');
      await runFfmpeg(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono', '-t', '1', '-y', quiet]);
      expect((await convertVoice(ffmpeg, readFileSync(quiet), 'wav')).silent).toBe(true);

      await expect(convertVoice(ffmpeg, Buffer.from('not audio'), 'm4a')).rejects.toThrow(/запис/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
