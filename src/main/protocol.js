// Serves the window's files over app://ui/ so the page never needs file:// or a web server.
import { net, protocol } from 'electron';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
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

export function serveApp({ speechDir = '' } = {}) {
  protocol.handle('app', async (request) => {
    const url = new URL(request.url);
    const file = url.host === 'ui' ? resolveRequest(url.pathname, speechDir) : null;
    if (!file) return new Response('Not found', { status: 404 });
    try {
      const type = TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
      const headers = { 'content-type': type, 'cache-control': 'no-cache' };
      if (type.startsWith('text/html')) {
        const html = (await readFile(file, 'utf8')).replace(/\r\n/g, '\n');
        headers['content-security-policy'] = contentPolicy(html);
        return new Response(html, { headers });
      }
      if (type.startsWith('text/javascript')) {
        // Workers do not inherit the page's policy, so every script brings it along.
        headers['content-security-policy'] = contentPolicy('');
        // They have no import map either, so the one bare import in transformers.js is filled in here.
        if (url.pathname.startsWith('/vendor/transformers/')) {
          const code = await readFile(file, 'utf8');
          return new Response(code.replace(/(from\s*)"onnxruntime-web\/webgpu"/, '$1"/vendor/onnxruntime/ort.webgpu.bundle.min.mjs"'), { headers });
        }
      }
      // Streamed, because the speech model is hundreds of megabytes.
      headers['content-length'] = String((await stat(file)).size);
      return new Response((await net.fetch(pathToFileURL(file).href)).body, { headers });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
}
