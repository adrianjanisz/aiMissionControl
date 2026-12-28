// Draws assets/icon.ico and the PNGs from tools/icon.svg.  npx electron tools/icon.mjs
import { app, BrowserWindow, nativeImage } from 'electron';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

app.setPath('userData', path.join(tmpdir(), `mission-control-icon-${process.pid}`));
const assets = path.resolve('assets');

app.whenReady().then(async () => {
  const svg = (await readFile('tools/icon.svg')).toString('base64');
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  await win.loadURL('about:blank');
  // Each size is drawn on its own, so small ones stay sharp.
  const draw = async (size) => {
    const url = await win.webContents.executeJavaScript(`(async () => {
      const image = new Image();
      image.src = 'data:image/svg+xml;base64,${svg}';
      await image.decode();
      const canvas = Object.assign(document.createElement('canvas'), { width: ${size}, height: ${size} });
      canvas.getContext('2d').drawImage(image, 0, 0, ${size}, ${size});
      return canvas.toDataURL('image/png');
    })()`);
    return nativeImage.createFromDataURL(url).toPNG();
  };
  const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];
  const images = await Promise.all(sizes.map(draw));

  const header = Buffer.alloc(6 + 16 * sizes.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  sizes.forEach((size, n) => {
    const at = 6 + 16 * n;
    header.writeUInt8(size % 256, at);
    header.writeUInt8(size % 256, at + 1);
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(images[n].length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += images[n].length;
  });

  await mkdir(assets, { recursive: true });
  await writeFile(path.join(assets, 'icon.ico'), Buffer.concat([header, ...images]));
  await writeFile(path.join(assets, 'icon-256.png'), images.at(-1));
  await writeFile(path.join(assets, 'tray.png'), images[sizes.indexOf(16)]);
  await writeFile(path.join(assets, 'tray@2x.png'), images[sizes.indexOf(32)]);
  app.exit(0);
});
