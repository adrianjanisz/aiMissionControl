// The pictures in your chats, one folder per agent. A file is named after what is in it, so the same one is only kept once.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { KINDS, measure } from '../renderer/picture-kinds.js';
import { resolvePicture } from './files.js';

// The API refuses a picture of more than 8000 pixels, or 10 MB once it is written as text. Some of its hosts stop at half of that.
const MAX_SIDE = 8_000;
const MAX_BYTES = 3_750_000;

const GONE = 'A picture is not there any more. Remove it and add it again.';

export class Pictures {
  #dir;
  #writing = new Map(); // file -> the promise of it being written

  constructor(dir) {
    this.#dir = dir;
  }

  #file = (agentId, id) => resolvePicture(`/picture/${agentId}/${id}`, this.#dir);

  /** Writes it unless it is there. The picture can be used at once: whoever reads it waits. */
  #store(agentId, bytes, { kind, width, height }, name) {
    const id = `${createHash('sha256').update(bytes).digest('hex').slice(0, 32)}.${kind}`;
    const file = this.#file(agentId, id);
    if (!file) return null;
    if (!this.#writing.has(file) && !existsSync(file)) {
      const write = async () => {
        await mkdir(path.dirname(file), { recursive: true });
        // Written beside it, then swapped, so a file with this name is always whole.
        await writeFile(`${file}.tmp`, bytes);
        await rename(`${file}.tmp`, file);
      };
      const done = write().finally(() => this.#writing.delete(file));
      done.catch((error) => console.error(`Could not keep a picture: ${error.message}`));
      this.#writing.set(file, done);
    }
    return { id, name, width, height };
  }

  /** One from the page. */
  async add(agentId, { name, data }) {
    const bytes = new Uint8Array(data);
    const found = measure(bytes);
    if (!found) throw new Error('Only PNG, JPEG, GIF and WebP pictures work.');
    if (bytes.length > MAX_BYTES || Math.max(found.width, found.height) > MAX_SIDE) throw new Error('That picture is too large.');
    const picture = this.#store(agentId, bytes, found, name);
    await this.#writing.get(this.#file(agentId, picture.id));
    return picture;
  }

  /** One from a chat, as Claude Code writes it: a block with the bytes as text. null when it is not in there. */
  keep(agentId, block, name = '') {
    if (block.source?.type !== 'base64') return null;
    const bytes = Buffer.from(String(block.source.data), 'base64');
    const found = measure(bytes);
    return found && this.#store(agentId, bytes, found, name);
  }

  #read(agentId, id) {
    const file = this.#file(agentId, id);
    try {
      return readFileSync(file);
    } catch {
      throw new Error(GONE);
    }
  }

  look(agentId, id, name = '') {
    const { width, height } = measure(this.#read(agentId, id));
    return { id, name, width, height };
  }

  /** The way Claude takes it. */
  block(agentId, id) {
    const data = this.#read(agentId, id).toString('base64');
    return { type: 'image', source: { type: 'base64', media_type: KINDS[id.split('.')[1]], data } };
  }

  /** The file behind an address in the page, or null. */
  async find(pathname) {
    const file = resolvePicture(pathname, this.#dir);
    await this.#writing.get(file)?.catch(() => {});
    return file;
  }

  async drop(agentId, id) {
    const file = this.#file(agentId, id);
    await this.#writing.get(file)?.catch(() => {});
    if (file) await rm(file, { force: true });
  }

  /** Waits for what is still being written, so the folder can be deleted. Returns it if there is one. */
  async release(agentId) {
    const folder = path.join(this.#dir, agentId);
    const under = [...this.#writing].filter(([file]) => path.dirname(file) === folder);
    await Promise.allSettled(under.map(([, done]) => done));
    return existsSync(folder) ? folder : null;
  }

  /** Which agents have a folder here. */
  owners() {
    return existsSync(this.#dir) ? readdirSync(this.#dir) : [];
  }

  /** Deletes an agent's pictures except these. Only for a chat whose pictures can be had again from Claude Code's own file. */
  async trim(agentId, keep) {
    const folder = path.join(this.#dir, agentId);
    for (const name of readdirSync(folder)) if (!keep.includes(name)) await rm(path.join(folder, name), { force: true });
  }
}

/**
 * Takes the pictures out of a message or a step's result. keep(block) saves one, or gives null and then it stays in `rest`.
 * `shown` is what the item gets: { pictures }, or nothing when there are none.
 */
export function splitPictures(content, keep) {
  if (!Array.isArray(content)) return { rest: content, shown: {} };
  const pictures = [];
  const rest = content.filter((block) => {
    const picture = block.type === 'image' ? keep(block) : null;
    if (picture) pictures.push(picture);
    return !picture;
  });
  return { rest, shown: pictures.length ? { pictures } : {} };
}

/** What to call a picture that came back from this step. */
export const pictureName = (step) => (step.tool === 'Read' ? path.win32.basename(step.detail) : '');
