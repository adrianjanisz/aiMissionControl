// Serves the window's files over app://ui/ so the page never needs file:// or a web server.
import { net, protocol } from 'electron';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { byteRange, contentPolicy, resolveRequest } from './files.js';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
};

export const APP_URL = 'app://ui/index.html';

/** Must run before the app is ready. */
export function registerScheme() {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
  ]);
}

/**
 * song() gives the one file outside the app that the page may play: the song the user chose, or ''.
 * picture(pathname) gives the file of a picture in a chat, or null.
 */
export function serveApp({ speechDir = '', song = () => '', picture = () => null } = {}) {
  protocol.handle('app', async (request) => {
    const url = new URL(request.url);
    let file = null;
    const isPicture = url.pathname.startsWith('/picture/');
    if (url.host === 'ui' && isPicture) file = await picture(url.pathname);
    else if (url.host === 'ui') file = url.pathname === '/music/song' ? song() : resolveRequest(url.pathname, speechDir);
    if (!file) return new Response('Not found', { status: 404 });
    try {
      const type = TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
      const headers = { 'content-type': type, 'cache-control': isPicture ? 'max-age=31536000, immutable' : 'no-cache' };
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
      const { size } = await stat(file);
      const address = pathToFileURL(file).href;
      headers['accept-ranges'] = 'bytes';
      const range = byteRange(request.headers.get('range'), size);
      if (!range) {
        headers['content-length'] = String(size);
        return new Response((await net.fetch(address)).body, { headers });
      }
      // A song is read in pieces, and once more from the start each time it goes round.
      const bytes = `${range.start}-${range.end}`;
      headers['content-length'] = String(range.end - range.start + 1);
      headers['content-range'] = `bytes ${bytes}/${size}`;
      return new Response((await net.fetch(address, { headers: { range: `bytes=${bytes}` } })).body, { status: 206, headers });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
}
