import { describe, expect, it } from 'vitest';
import type { FilesRepo } from '../../src/db/repositories/files';
import { generateImageTool } from '../../src/agent/tools/actions';
import type { ImageService } from '../../src/llm/types';
import type { FileStorage } from '../../src/media/storage';

describe('generate_image daily limit', () => {
  it('refuses to draw once the account used its pictures for the last 24 hours', async () => {
    let generated = 0;
    let since: Date | null = null;
    const images = { generate: async () => ({ data: Buffer.from('png'), mime: 'image/png' }) } as unknown as ImageService;
    const files = {
      countGeneratedImagesSince: (_user: string, from: Date) => {
        since = from;
        return generated;
      },
      insert: () => {
        generated += 1;
      },
    } as unknown as FilesRepo;
    const storage = { write: async () => undefined } as unknown as FileStorage;
    const now = new Date('2026-12-06T12:00:00Z');
    const tool = generateImageTool(images, files, storage, () => now, 2);
    const context = { userId: 'u' } as Parameters<typeof tool.run>[1];
    expect((await tool.run({ prompt: 'a' }, context)).attachmentIds).toHaveLength(1);
    expect((await tool.run({ prompt: 'b' }, context)).attachmentIds).toHaveLength(1);
    const refused = await tool.run({ prompt: 'c' }, context);
    expect(refused.attachmentIds).toBeUndefined();
    expect(refused.output).toMatch(/не больше 2 изображений за сутки/);
    expect(since).toEqual(new Date('2026-12-05T12:00:00Z'));
  });
});
