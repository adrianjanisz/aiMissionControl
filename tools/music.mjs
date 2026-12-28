// Plays the score in music-score.js into assets/music.ogg.  npx electron tools/music.mjs
import { app, BrowserWindow, protocol } from 'electron';
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const PAGE = `<!doctype html><script type="module">
  import { LENGTH, RATE, render } from './music-score.js';
  import { encode } from './ogg-opus.js';
  try {
    const sides = await render();
    // A second more at both ends. The player loops inside them, so the seam is never at the edge of the file.
    const around = sides.map((side) => {
      const padded = new Float32Array((LENGTH + 2) * RATE);
      padded.set(side.subarray(-RATE));
      padded.set(side, RATE);
      padded.set(side.subarray(0, RATE), (LENGTH + 1) * RATE);
      return padded;
    });
    await fetch('/done', { method: 'POST', body: await encode(around, 128_000) });
  } catch (error) {
    await fetch('/failed', { method: 'POST', body: String(error.stack) });
  }
</script>`;

app.setPath('userData', path.join(tmpdir(), `event-horizon-music-${process.pid}`));
protocol.registerSchemesAsPrivileged([{ scheme: 'tool', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

app.whenReady().then(() => {
  protocol.handle('tool', async (request) => {
    const { pathname } = new URL(request.url);
    if (pathname === '/') return new Response(PAGE, { headers: { 'content-type': 'text/html' } });
    if (pathname === '/done') {
      const file = path.resolve('assets/music.ogg');
      const bytes = Buffer.from(await request.arrayBuffer());
      await writeFile(file, bytes);
      console.log(`${file} ${(bytes.length / 1e6).toFixed(1)} MB`);
      setImmediate(() => app.exit(0));
      return new Response();
    }
    if (pathname === '/failed') {
      console.error(await request.text());
      setImmediate(() => app.exit(1));
      return new Response();
    }
    if (!['/music-score.js', '/ogg-opus.js'].includes(pathname)) return new Response('', { status: 404 });
    return new Response(await readFile(path.join('tools', pathname), 'utf8'), { headers: { 'content-type': 'text/javascript' } });
  });
  new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } }).loadURL('tool://music/');
});
