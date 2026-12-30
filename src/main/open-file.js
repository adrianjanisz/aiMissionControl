// Opens files that Claude writes about. What Claude writes can come from a web page, so nothing here may ever run a file:
// only kinds that are safe go to their usual program, text goes to an editor, and the rest is only shown in its folder.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { lstat, open, readlink, realpath } from 'node:fs/promises';
import path from 'node:path';
import { isName, MOST_NAMES, readName } from '../renderer/file-names.js';
import { isInside } from './deleting.js';

/**
 * What the usual program only shows. Everything that is not here is taken to be dangerous: scripts, programs, shortcuts,
 * installers, and Office files that can hold macros. A web page opens in the browser, which keeps it away from this PC.
 */
const SHOWN = new Set(
  [
    'pdf docx xlsx pptx odt ods odp rtf epub csv tsv txt log',
    'png jpg jpeg jfif gif webp bmp tif tiff ico heic heif avif svg',
    'mp3 wav ogg oga opus flac m4a aac mid midi',
    'mp4 m4v mov mkv webm avi mpg mpeg',
    'html htm',
  ].flatMap((kinds) => kinds.split(' ')),
);
const PLAIN = new Set(['txt', 'log', 'csv', 'tsv', 'html', 'htm', 'svg']); // with a line in the name, that line is what matters

const ON_THIS_PC = /^[a-z]:\\[^:]*$/i; // not a network, not a device, not a hidden part of a file
const MOST_LINKS = 20;
const START = 8_000; // bytes. Enough to tell text from the rest

const partsOf = (file) => file.slice(3).split('\\').filter(Boolean);

/** Where a link leads, '' when it is none, or null when there is nothing. */
async function linkAt(file) {
  try {
    return (await lstat(file)).isSymbolicLink() ? path.resolve(path.dirname(file), await readlink(file)) : '';
  } catch {
    return null;
  }
}

/**
 * Where a path really leads, or ''. It goes one part at a time and reads every link before it follows it: only asking about
 * a file on a server already tells that server who is asking. `seen` remembers the answers for one question.
 */
async function realPlace(file, seen) {
  let left = MOST_LINKS;
  let place = file.slice(0, 3);
  let parts = partsOf(file);
  while (parts.length) {
    const [part, ...rest] = parts;
    if (!isName(part)) return '';
    const next = path.join(place, part);
    if (!seen.has(next)) seen.set(next, linkAt(next));
    const target = await seen.get(next);
    if (target === null) return '';
    if (target && (!left-- || !ON_THIS_PC.test(target))) return '';
    place = target ? target.slice(0, 3) : next;
    parts = target ? [...partsOf(target), ...rest] : rest;
  }
  return place;
}

async function find(name, folder, seen) {
  const wanted = readName(name);
  if (!wanted) return null;
  const file = path.resolve(folder, wanted.path);
  if (!ON_THIS_PC.test(file) || (!path.isAbsolute(wanted.path) && !isInside(file, folder))) return null;
  const place = await realPlace(file, seen);
  // The long name in full. The short one ("REPORT~1.PDF") can end differently.
  const full = place && (await realpath(place).catch(() => ''));
  if (!full || !ON_THIS_PC.test(full) || !partsOf(full).every(isName)) return null;
  const found = await lstat(full).catch(() => null);
  if (!found || !(found.isFile() || found.isDirectory())) return null;
  return { path: full, folder: found.isDirectory(), line: wanted.line, column: wanted.column };
}

/** The file or folder a name stands for: { path, folder, line, column }, or null. `folder` is the chat's own. */
export const findFile = (name, folder) => find(name, folder, new Map());

/** The same for all the names in a message: for each { path, folder }, or null. */
export async function findFiles(names, folder) {
  if (!Array.isArray(names) || names.length > MOST_NAMES) throw new Error('Those are too many names.');
  const seen = new Map();
  return Promise.all(
    names.map(async (name) => {
      const found = await find(name, folder, seen);
      return found && { path: found.path, folder: found.folder };
    }),
  );
}

async function isText(file) {
  const handle = await open(file, 'r');
  try {
    const { bytesRead, buffer } = await handle.read(Buffer.alloc(START), 0, START, 0);
    const start = buffer.subarray(0, bytesRead);
    const wide = bytesRead > 1 && ((start[0] === 0xff && start[1] === 0xfe) || (start[0] === 0xfe && start[1] === 0xff));
    return wide || !start.includes(0);
  } finally {
    await handle.close();
  }
}

/** How a file is opened: 'program', the usual one, 'text', in an editor, or 'show', only shown in its folder. */
export async function wayToOpen({ path: file, folder, line }) {
  // "x.{…}" is not a folder to Explorer but whatever Windows part those letters stand for.
  if (folder) return /\.\{/.test(file) ? 'show' : 'program';
  const kind = path.extname(file).slice(1).toLowerCase();
  if (SHOWN.has(kind) && !(line && PLAIN.has(kind))) return 'program';
  if (kind === 'code-workspace') return 'show'; // VS Code would open it with the tasks and settings in it
  return (await isText(file).catch(() => false)) ? 'text' : 'show';
}

/** VS Code when it is installed, else Notepad. Looked for only where they are installed, so nothing else can pose as them. */
export function editorFor({ path: file, line, column }, env = process.env, isThere = existsSync) {
  const homes = [env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs'), env.ProgramFiles, env['ProgramFiles(x86)']];
  const code = homes.filter(Boolean).map((home) => path.join(home, 'Microsoft VS Code', 'Code.exe')).find((program) => isThere(program));
  if (code) return { program: code, args: ['--goto', [file, ...(line ? [line, ...(column ? [column] : [])] : [])].join(':')] };
  return { program: path.join(env.SystemRoot || 'C:\\Windows', 'System32', 'notepad.exe'), args: [file] };
}

/** Starts a program that goes on by itself. No shell, so nothing in a name means anything. */
export function startProgram(program, args) {
  // VS Code is made with Electron too, and would listen to what is meant for this app.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(ELECTRON_|NODE_)/i.test(name)));
  return new Promise((done, failed) => {
    const child = spawn(program, args, { env, detached: true, stdio: 'ignore' });
    child.once('error', failed);
    child.once('spawn', () => {
      child.unref();
      done();
    });
  });
}

/** shell: Electron's. start(program, args): see startProgram */
export async function openFile(name, folder, { shell, start }) {
  const found = await findFile(name, folder);
  if (!found) throw new Error('it is not there any more.');
  const way = await wayToOpen(found);
  if (way === 'program' && !(await shell.openPath(found.folder ? found.path.replace(/\\?$/, '\\') : found.path))) return;
  if (way === 'text') {
    const { program, args } = editorFor(found);
    try {
      return await start(program, args);
    } catch (error) {
      console.error(`Could not start ${program}: ${error.message}`);
    }
  }
  shell.showItemInFolder(found.path);
}
