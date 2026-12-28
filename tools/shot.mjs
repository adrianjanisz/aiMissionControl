// Screenshots a renderer page with the real GPU, without showing a window.
//
//   npx electron tools/shot.mjs --page space/demo.html --out shot.png --wait 2500 --size 1600x900
//   --eval "window.demo.focus(2)" runs before a second wait (--after, ms), then the picture is taken.
//   --out can hold {n} with --frames 4 --every 400 for a short sequence.
//
// Prints console errors and the frame rate. Exits 1 if the page logged an error.
import { app, BrowserWindow } from 'electron';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { registerScheme, serveApp } from '../src/main/protocol.js';

const args = {};
const argv = process.argv.slice(2);
for (let n = 0; n < argv.length; n++) {
  if (argv[n].startsWith('--') && n + 1 < argv.length) args[argv[n].slice(2)] = argv[++n];
}
const [width, height] = (args.size ?? '1600x900').split('x').map(Number);
const wait = (ms) => new Promise((done) => setTimeout(done, Number(ms)));

registerScheme();
app.commandLine.appendSwitch('force_high_performance_gpu');
// Its own profile, so several can run at once and none touches the real app's data.
app.setPath('userData', path.join(tmpdir(), `mission-control-shot-${process.pid}`));
setTimeout(() => {
  console.error('Gave up after 60 seconds.');
  app.exit(2);
}, 60_000).unref();

app.whenReady().then(async () => {
  serveApp();
  const win = new BrowserWindow({
    width,
    height,
    useContentSize: true,
    show: false,
    backgroundColor: '#04060a',
    webPreferences: { offscreen: true, backgroundThrottling: false },
  });
  win.webContents.setFrameRate(60);

  let errors = 0;
  win.webContents.on('console-message', (event) => {
    if (event.level === 'error' || event.level === 'warning') console.log(`[${event.level}] ${event.message}`);
    if (event.level === 'error') errors++;
  });
  win.webContents.on('render-process-gone', (_event, details) => {
    console.error(`Page crashed: ${details.reason}`);
    app.exit(1);
  });

  try {
    await win.loadURL(`app://ui/${args.page ?? 'index.html'}`);
    await wait(args.wait ?? 2000);
    if (args.eval) {
      const value = await win.webContents.executeJavaScript(args.eval);
      if (value !== undefined) console.log('eval:', JSON.stringify(value));
      await wait(args.after ?? 1500);
    }
    const fps = await win.webContents.executeJavaScript(
      'new Promise((done) => { let n = 0; const t = performance.now(); (function f() { n++; const d = performance.now() - t; d > 1000 ? done(Math.round(n * 1000 / d)) : requestAnimationFrame(f); })(); })',
    );
    const frames = Number(args.frames ?? 1);
    for (let n = 0; n < frames; n++) {
      if (n) await wait(args.every ?? 400);
      const file = path.resolve((args.out ?? 'out/shot.png').replace('{n}', n));
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, (await win.webContents.capturePage()).toPNG());
      console.log(file);
    }
    console.log(`fps ${fps}, errors ${errors}`);
  } catch (error) {
    console.error(error);
    errors++;
  }
  app.exit(errors ? 1 : 0);
});
