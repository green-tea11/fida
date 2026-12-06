import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestContext } from '../helpers/app';

describe('built web app on the same address as the API', () => {
  let ctx: TestContext;
  let webDir: string;

  beforeAll(async () => {
    webDir = mkdtempSync(path.join(tmpdir(), 'fida-web-'));
    writeFileSync(path.join(webDir, 'index.html'), '<!doctype html><title>Fida</title>');
    mkdirSync(path.join(webDir, '_expo', 'static', 'js'), { recursive: true });
    writeFileSync(path.join(webDir, '_expo', 'static', 'js', 'app.js'), 'console.info("app")');
    writeFileSync(path.join(webDir, 'canvaskit.wasm'), Buffer.from([0, 97, 115, 109]));
    ctx = await createTestApp({ env: { WEB_DIR: webDir } });
  });

  afterAll(async () => {
    await ctx.close();
    rmSync(webDir, { recursive: true, force: true });
  });

  it('serves the page and its files with the right types', async () => {
    const page = await ctx.app.inject({ method: 'GET', url: '/' });
    expect(page.statusCode).toBe(200);
    expect(page.headers['content-type']).toMatch(/text\/html/);
    expect(page.body).toContain('<title>Fida</title>');

    const script = await ctx.app.inject({ method: 'GET', url: '/_expo/static/js/app.js' });
    expect(script.headers['content-type']).toMatch(/javascript/);
    const wasm = await ctx.app.inject({ method: 'GET', url: '/canvaskit.wasm' });
    expect(wasm.headers['content-type']).toBe('application/wasm');
  });

  it('opens any in-app path with the page, but keeps API errors as JSON', async () => {
    const deep = await ctx.app.inject({ method: 'GET', url: '/chat/123' });
    expect(deep.statusCode).toBe(200);
    expect(deep.body).toContain('<title>Fida</title>');

    const api = await ctx.app.inject({ method: 'GET', url: '/api/no-such-thing' });
    expect(api.statusCode).toBe(404);
    expect(api.json()).toMatchObject({ error: { code: 'not_found' } });
    const health = await ctx.app.inject({ method: 'GET', url: '/health' });
    expect(health.json()).toMatchObject({ ok: true });
  });

  it('never serves files outside the web folder', async () => {
    for (const url of ['/../package.json', '/%2e%2e/%2e%2e/package.json', '/..%5c..%5cpackage.json']) {
      const response = await ctx.app.inject({ method: 'GET', url });
      expect(response.body).not.toContain('"name"');
    }
  });
});
