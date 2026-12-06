import { describe, expect, it } from 'vitest';
import { imageHandlers, isAllowedImageUrl, isSafeExternalUrl } from './safeUrl';

describe('isSafeExternalUrl', () => {
  it('разрешает http, https и mailto', () => {
    expect(isSafeExternalUrl('http://example.com')).toBe(true);
    expect(isSafeExternalUrl('https://example.com/a?b=1')).toBe(true);
    expect(isSafeExternalUrl('mailto:a@b.co')).toBe(true);
  });

  it('не зависит от регистра и пробелов по краям', () => {
    expect(isSafeExternalUrl('  HTTPS://Example.com ')).toBe(true);
    expect(isSafeExternalUrl('MailTo:a@b.co')).toBe(true);
  });

  it('отклоняет опасные схемы', () => {
    for (const url of ['javascript:alert(1)', 'file:///etc/passwd', 'intent://x#Intent;end', 'tel:112', 'data:text/html,x', 'sms:1']) {
      expect(isSafeExternalUrl(url)).toBe(false);
    }
  });

  it('отклоняет схему, замаскированную пробелами и переводами строк', () => {
    expect(isSafeExternalUrl('java\nscript:alert(1)')).toBe(false);
    expect(isSafeExternalUrl(' javascript:alert(1)')).toBe(false);
  });

  it('отклоняет пустое, относительное и неразбираемое', () => {
    expect(isSafeExternalUrl('')).toBe(false);
    expect(isSafeExternalUrl('   ')).toBe(false);
    expect(isSafeExternalUrl('/relative/path')).toBe(false);
    expect(isSafeExternalUrl('example.com')).toBe(false);
    expect(isSafeExternalUrl('http://')).toBe(false);
  });

  it('отклоняет не-строки', () => {
    expect(isSafeExternalUrl(undefined as unknown as string)).toBe(false);
    expect(isSafeExternalUrl(null as unknown as string)).toBe(false);
  });
});

describe('imageHandlers / isAllowedImageUrl', () => {
  const server = 'http://192.168.1.5:8787';

  it('пускает data:image, blob: и файлы своего сервера', () => {
    expect(isAllowedImageUrl('data:image/png;base64,AAAA', server)).toBe(true);
    expect(isAllowedImageUrl('blob:http://localhost:8081/abc', server)).toBe(true);
    expect(isAllowedImageUrl('http://192.168.1.5:8787/files/a.png', server)).toBe(true);
    expect(isAllowedImageUrl('HTTP://192.168.1.5:8787/FILES/a.png', server)).toBe(true);
  });

  it('учитывает адрес сервера с путём и слэшем на конце', () => {
    expect(isAllowedImageUrl('https://fida.example/files/a.png', 'https://fida.example/')).toBe(true);
  });

  it('блокирует чужие сайты: картинка не должна делать запрос без клика', () => {
    expect(isAllowedImageUrl('https://evil.example/p?d=secret', server)).toBe(false);
    expect(isAllowedImageUrl('http://192.168.1.5:8787.evil.example/files/a.png', server)).toBe(false);
    expect(isAllowedImageUrl('http://192.168.1.5:8787@evil.example/files/a.png', server)).toBe(false);
  });

  it('блокирует свой сервер вне /files/ и другие схемы', () => {
    expect(isAllowedImageUrl('http://192.168.1.5:8787/api/me', server)).toBe(false);
    expect(isAllowedImageUrl('file:///etc/passwd', server)).toBe(false);
    expect(isAllowedImageUrl('data:text/html;base64,AAAA', server)).toBe(false);
    expect(isAllowedImageUrl('/files/a.png', server)).toBe(false);
  });

  it('без адреса сервера остаются только data:image и blob:', () => {
    expect(imageHandlers('')).toEqual(['data:image/', 'blob:']);
    expect(imageHandlers('not a url')).toEqual(['data:image/', 'blob:']);
    expect(isAllowedImageUrl('https://x.example/files/a.png', '')).toBe(false);
  });
});
