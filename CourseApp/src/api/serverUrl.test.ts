import { describe, expect, it } from 'vitest';
import { webServerUrl } from './serverUrl';

const at = (href: string) => {
  const url = new URL(href);
  return { protocol: url.protocol, hostname: url.hostname, port: url.port, origin: url.origin };
};

describe('webServerUrl', () => {
  it('talks to port 8787 next to the Metro dev server', () => {
    expect(webServerUrl(at('http://localhost:8081/'))).toBe('http://localhost:8787');
    expect(webServerUrl(at('http://192.168.1.5:8081/chat'))).toBe('http://192.168.1.5:8787');
  });

  it('uses the address the app was opened from when the server serves it (tunnel, LAN)', () => {
    expect(webServerUrl(at('https://quiet-river.trycloudflare.com/'))).toBe('https://quiet-river.trycloudflare.com');
    expect(webServerUrl(at('http://192.168.1.5:8787/'))).toBe('http://192.168.1.5:8787');
  });
});
