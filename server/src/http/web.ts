import { createReadStream, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import type { FastifyReply, FastifyRequest } from 'fastify';

/**
 * The built web app (`npx expo export -p web` in CourseApp) served from the same address as the
 * API. One address is what a tunnel needs: a partner opens one https link and the app talks to the
 * server it came from.
 */

const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

/**
 * Content-Security-Policy of the page: scripts only from this server (CanvasKit needs WebAssembly),
 * no frames around it, pictures and sound only from here or from memory (blob:, data:). An injected
 * script or a picture link in a model's reply cannot call out to another site.
 */
export const WEB_APP_CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  // react-native-web writes its styles into <style> tags at run time
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' blob: data:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

/** Addresses that belong to the API: their misses stay JSON errors, never the page. */
const API_PREFIXES = ['/api/', '/files/', '/health'];

const isApiPath = (pathname: string): boolean =>
  pathname === '/api' || API_PREFIXES.some((prefix) => pathname.startsWith(prefix));

/** The file inside `root` for a URL path, or null when the path is bad or leaves the folder. */
export function resolveWebFile(root: string, urlPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath.split('?')[0] ?? '/');
  } catch {
    return null;
  }
  const target = path.resolve(root, `.${path.posix.normalize(decoded.replace(/\\/g, '/'))}`);
  if (target !== root && !target.startsWith(root + path.sep)) return null;
  return existsSync(target) && statSync(target).isFile() ? target : null;
}

/**
 * Serves the web app for GET requests the API does not know. A real file goes out as is; any other
 * in-app path gets index.html, so links inside the app open after a reload. Returns false when
 * this request is not the web app's to answer.
 */
export function serveWebApp(webDir: string, request: FastifyRequest, reply: FastifyReply): boolean {
  if (request.method !== 'GET' && request.method !== 'HEAD') return false;
  const pathname = request.url.split('?')[0] ?? '/';
  if (isApiPath(pathname)) return false;
  const root = path.resolve(webDir);
  const index = path.join(root, 'index.html');
  if (!existsSync(index)) return false;
  const file = resolveWebFile(root, pathname) ?? index;
  const type = TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
  if (file === index) void reply.header('Content-Security-Policy', WEB_APP_CSP);
  void reply
    .header('X-Content-Type-Options', 'nosniff')
    // the page itself is never cached, so a new build shows up on reload; hashed bundles may be
    .header('Cache-Control', file === index ? 'no-cache' : 'public, max-age=3600')
    .type(type)
    .send(createReadStream(file));
  return true;
}
