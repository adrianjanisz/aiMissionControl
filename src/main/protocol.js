// Serves the window's files over app://ui/ so the page never needs file:// or a web server.
import { protocol } from 'electron';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { contentPolicy, resolveRequest } from './files.js';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

export const APP_URL = 'app://ui/index.html';

/** Must run before the app is ready. */
export function registerScheme() {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ]);
}

export function serveApp() {
  protocol.handle('app', async (request) => {
    const url = new URL(request.url);
    const file = url.host === 'ui' ? resolveRequest(url.pathname) : null;
    if (!file) return new Response('Not found', { status: 404 });
    try {
      const type = TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
      const headers = { 'content-type': type, 'cache-control': 'no-cache' };
      if (type.startsWith('text/html')) {
        const html = (await readFile(file, 'utf8')).replace(/\r\n/g, '\n');
        headers['content-security-policy'] = contentPolicy(html);
        return new Response(html, { headers });
      }
      return new Response(await readFile(file), { headers });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
}
