import { describe, expect, it } from 'vitest';
import type { ToolName } from '../../api/types';
import { denserOrb, orbForTool, orbForVoice, ORB_STATES } from './orbStates';

const TOOLS: ToolName[] = [
  'search_knowledge',
  'search_chats',
  'recent_chats',
  'read_chat',
  'web_search',
  'read_webpage',
  'generate_image',
  'remember',
  'schedule_task',
];

describe('orbForTool', () => {
  it('shows what the agent is doing with a matching animation', () => {
    expect(orbForTool('search_knowledge')).toBe('searching');
    expect(orbForTool('web_search')).toBe('searching');
    expect(orbForTool('search_chats')).toBe('connecting');
    expect(orbForTool('read_chat')).toBe('connecting');
    expect(orbForTool('generate_image')).toBe('shaping');
    expect(orbForTool('remember')).toBe('weaving');
    expect(orbForTool('schedule_task')).toBe('working');
  });

  it('has an animation for every tool, and a calm one for tools it does not know yet', () => {
    for (const tool of TOOLS) expect(ORB_STATES).toContain(orbForTool(tool));
    expect(orbForTool('future_tool' as ToolName)).toBe('working');
  });
});

describe('denserOrb', () => {
  it('adds rings and dots for a large orb and leaves sizes and timing alone', () => {
    const listening = { rings: 9, lonDensity: 23, rBase: 0.6, rDepth: 1.7, rsPow: 0.6, rMin: 0.3 };
    expect(denserOrb(listening, 1.5)).toEqual({ rings: 14, lonDensity: 35, rBase: 0.6, rDepth: 1.7, rsPow: 0.6, rMin: 0.3 });
    expect(listening.rings).toBe(9); // исходные настройки не меняются
  });

  it('keeps the shape of the morph and the logic of the web as they are', () => {
    const morph = { rDot: 0.008, iconD: 0.702, spread: 1.45 };
    expect(denserOrb(morph, 1.5)).toEqual(morph);
    const web = { nodeN: 41, thr: 0.72, signals: 7 };
    expect(denserOrb(web, 1.5)).toEqual({ nodeN: 62, thr: 0.72, signals: 7 });
  });

  it('does nothing at factor 1', () => {
    const opts = { latRings: 11, lonDensity: 29 };
    expect(denserOrb(opts, 1)).toBe(opts);
  });
});

describe('orbForVoice', () => {
  it('follows the conversation: breathe, listen, solve, compose', () => {
    expect(orbForVoice('idle')).toEqual({ state: 'breathing', tone: 'ink' });
    expect(orbForVoice('listening')).toEqual({ state: 'listening', tone: 'accent' });
    expect(orbForVoice('thinking')).toEqual({ state: 'solving', tone: 'ink' });
    expect(orbForVoice('speaking')).toEqual({ state: 'composing', tone: 'ink' });
  });
});
