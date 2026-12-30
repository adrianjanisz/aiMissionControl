// Files and folders you hand to Claude with a message. Claude Code runs on this PC, so it only has to know where they are.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isInside } from './deleting.js';

const AT_ONCE = 100_000; // bytes of one message that Claude Code reads right away. Into the rest Claude looks when it needs it
const MAX_COPY = 100_000_000; // bytes

const HEADING = 'Attached files:';
const LIST = new RegExp(`(?:^|\\n\\n)${HEADING}\\n((?:@?"[^"\\n]+"(?:\\n|$))+)$`);
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

const hash = (data) => createHash('sha256').update(data).digest('hex').slice(0, 32);

/** What the page gets to see. The id stays the same, so the same file is not added twice. */
const viewOf = (file, folder, size) => ({ id: hash(file.toLowerCase()), path: file, name: path.win32.basename(file) || file, folder, ...(size !== undefined && { size }) });

const viewFrom = (file, found) => (found.isDirectory() ? viewOf(file, true) : viewOf(file, false, found.size));

function realPath(file) {
  try {
    return realpathSync.native(file);
  } catch {
    return '';
  }
}

/** A name Windows takes, and nothing that leads to another folder. */
function safeName(name) {
  const { name: stem, ext } = path.win32.parse(path.win32.basename(name).replace(/[\x00-\x1f<>:"|?*]/g, '_').replace(/[. ]+$/, ''));
  const safe = `${stem.slice(0, 80)}${ext.slice(0, 20)}` || 'file';
  return RESERVED.test(safe) ? `_${safe}` : safe;
}

export class Attached {
  #dir;
  #temp;

  /** dir: where copies are kept, one folder per agent. temp: Windows' own folder for files that only pass through */
  constructor(dir, { temp = '' } = {}) {
    this.#dir = dir;
    this.#temp = realPath(temp) || temp;
  }

  #folder(agentId) {
    if (!/^[\w-]{1,100}$/.test(agentId)) throw new Error('That is not a chat.');
    return path.join(this.#dir, agentId);
  }

  /**
   * One from the page. `from` is where it is, or '' when it has no place on this PC: dragged out of a web page, say. Then
   * a copy of `data` is kept, and also of what other programs put into the temporary folder, because they clear it again.
   */
  async add(agentId, { path: from = '', name = '', data = null }) {
    if (!from && !data) throw new Error('it has no place on this PC.');
    if (!from) return this.#copy(agentId, name, new Uint8Array(data));
    const found = path.isAbsolute(from) && (await stat(from).catch(() => null));
    if (!found || !(found.isFile() || found.isDirectory())) throw new Error('it is not there any more.');
    const passing = this.#temp && found.isFile() && found.size <= MAX_COPY && isInside(from, this.#temp);
    return passing ? this.#copy(agentId, path.basename(from), await readFile(from)) : viewFrom(path.resolve(from), found);
  }

  async #copy(agentId, name, bytes) {
    if (bytes.length > MAX_COPY) throw new Error('it is larger than 100 MB. Save it on this PC first.');
    const folder = path.join(this.#folder(agentId), hash(bytes).slice(0, 16));
    const file = path.join(folder, safeName(name));
    await mkdir(folder, { recursive: true });
    await writeFile(file, bytes);
    // Word and others are careful with what came from the internet, and a copy would lose that mark.
    await writeFile(`${file}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n').catch(() => {});
    return viewOf(file, false, bytes.length);
  }

  /** As it is right now. Throws when it is gone. */
  look({ path: file, name }) {
    const found = (() => {
      try {
        return statSync(file);
      } catch {
        return null;
      }
    })();
    if (!found) throw new Error(`${name} is not there any more. Remove it or put it back.`);
    return viewFrom(file, found);
  }

  /** Deletes it when it is a copy that is kept here. The user's own files are never touched. */
  async drop(agentId, { path: file }) {
    const folder = this.#folder(agentId);
    if (path.dirname(path.dirname(file)) === folder) await rm(path.dirname(file), { recursive: true, force: true });
  }

  /** The folder with an agent's copies, if there is one. */
  release(agentId) {
    const folder = this.#folder(agentId);
    return existsSync(folder) ? folder : null;
  }

  /** Which agents have a folder here. */
  owners() {
    return existsSync(this.#dir) ? readdirSync(this.#dir) : [];
  }
}

/**
 * The message as Claude gets it. Claude Code puts what is in a file next to the message when its path stands behind an @.
 * It does that up to 25,000 tokens for each one, so only while they are small. It passes over Word files, archives and
 * names with a #, and over all of them while it works. Then the path is still there for Claude to read.
 */
export function withFiles(text, files) {
  if (!files.length) return text;
  let left = AT_ONCE;
  const lines = files.map(({ path: file, folder, size = 0 }) => {
    const now = size <= left && !file.includes('#');
    if (now) left -= size;
    return `${now ? '@' : ''}"${folder ? file.replace(/\\?$/, '\\') : file}"`;
  });
  return [...(text ? [text, ''] : []), HEADING, ...lines].join('\n');
}

/** Takes that apart again: { text, files }. */
export function splitFiles(message) {
  const found = LIST.exec(message);
  const paths = found?.[1].trimEnd().split('\n').map((line) => line.replace(/^@?"|"$/g, '')) ?? [];
  if (!paths.length || !paths.every((file) => path.win32.isAbsolute(file))) return { text: message, files: [] };
  return {
    text: message.slice(0, found.index).trimEnd(),
    files: paths.map((file) => (file.endsWith('\\') && path.win32.dirname(file) !== file ? viewOf(file.slice(0, -1), true) : viewOf(file, file.endsWith('\\')))),
  };
}

/** What a chat remembers of files that were handed over: where they are, and where that really leads. */
export const placesOf = (files) => files.flatMap(({ path: file }) => [file, realPath(file)]).filter(Boolean);

/** Whether a step does nothing but read what was handed over: one of those files, or something in one of those folders. */
export function onlyReads(tool, input, places) {
  const target = { Read: input.file_path, Grep: input.path, Glob: input.path }[tool];
  if (!places.length || typeof target !== 'string' || !path.isAbsolute(target)) return false;
  if (tool === 'Glob' && /^[\\/]|:|\.\./.test(String(input.pattern))) return false; // it can lead out of the folder it starts in
  const given = (file) => places.some((place) => isInside(file, place));
  if (!given(target)) return false;
  const real = realPath(target); // a link in a folder can lead out of it too
  return real !== '' && given(real);
}
