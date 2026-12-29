// Which files the page may load, and what it may run. No Electron in here, so it can be tested with plain Node.
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const RENDERER = path.join(ROOT, 'src', 'renderer');
const MODULES = path.join(ROOT, 'node_modules');

// Only these packages can be reached from the page.
const VENDOR = {
  three: path.join(MODULES, 'three'),
  marked: path.join(MODULES, 'marked'),
  dompurify: path.join(MODULES, 'dompurify'),
  transformers: path.join(MODULES, '@huggingface', 'transformers', 'dist'),
  onnxruntime: path.join(MODULES, 'onnxruntime-web', 'dist'),
  'martian-mono': path.join(MODULES, '@fontsource-variable', 'martian-mono'),
  'hanken-grotesk': path.join(MODULES, '@fontsource-variable', 'hanken-grotesk'),
};

/**
 * Maps a request path to a file on disk, or null when it falls outside the allowed folders.
 * speechDir is where the downloaded speech model lives. The page reads it from /speech/.
 */
export function resolveRequest(pathname, speechDir = '') {
  let clean;
  try {
    clean = decodeURIComponent(pathname).replace(/^\/+/, '');
  } catch {
    return null;
  }
  if (clean === 'music/theme.ogg') return path.join(ROOT, 'assets', 'music.ogg');
  let base = RENDERER;
  let rest = clean || 'index.html';
  if (clean.startsWith('vendor/')) {
    const [, name, ...tail] = clean.split('/');
    if (!Object.hasOwn(VENDOR, name)) return null;
    base = VENDOR[name];
    rest = tail.join('/');
  } else if (clean.startsWith('speech/')) {
    if (!speechDir) return null;
    base = path.resolve(speechDir);
    rest = clean.slice('speech/'.length);
  }
  const file = path.resolve(base, rest);
  return file.startsWith(base + path.sep) ? file : null;
}

// No dots or slashes in either part, so there is no way to another folder.
const PICTURE = /^\/picture\/([\w-]{1,100})\/([0-9a-f]{32}\.(?:png|jpg|gif|webp))$/;

/** Maps /picture/<agentId>/<id> to its file in the folder with the pictures, or null for anything else. */
export function resolvePicture(pathname, dir) {
  const [, agentId, id] = PICTURE.exec(pathname) ?? [];
  return id ? path.join(dir, agentId, id) : null;
}

/** Which bytes a player asks for with "bytes=100-" or "bytes=100-199". null for anything else. */
export function byteRange(header, size) {
  const [, from, to] = /^bytes=(\d+)-(\d*)$/.exec(header ?? '') ?? [];
  if (from === undefined) return null;
  const range = { start: Number(from), end: to ? Math.min(Number(to), size - 1) : size - 1 };
  return range.start <= range.end ? range : null;
}

// The import map has to be inline, so it is allowed by hash and every other inline script stays blocked.
export function contentPolicy(html) {
  const hashes = [...html.matchAll(/<script type="importmap">([\s\S]*?)<\/script>/g)].map(
    ([, body]) => `'sha256-${createHash('sha256').update(body).digest('base64')}'`,
  );
  return [
    "default-src 'none'",
    `script-src 'self' 'wasm-unsafe-eval' ${hashes.join(' ')}`.trim(), // wasm runs the speech model
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "media-src 'self'",
    "connect-src 'self'",
    "worker-src 'self' blob:",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}
