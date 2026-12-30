// Copies of files as they were right before the app had them changed back, so that can be undone too. One folder per agent.
import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { namesOf } from './rewind.js';

const KEPT_FOR = 30 * 86_400_000; // ms
const LIST = 'files.json'; // [{ path, copy }]. copy: the name of the copy, or null when there was no such file

const isGone = (error) => error.code === 'ENOENT' || error.code === 'ENOTDIR';
const contentOf = (file) =>
  readFile(file).catch((error) => {
    if (isGone(error)) return null;
    throw error;
  });

export class Copies {
  #dir;

  constructor(dir) {
    this.#dir = dir;
  }

  #folder = (owner, id) => path.join(this.#dir, path.basename(owner), path.basename(id));

  has = (owner, id) => existsSync(path.join(this.#folder(owner, id), LIST));

  async #list(owner, id) {
    const folder = this.#folder(owner, id);
    const list = JSON.parse(await readFile(path.join(folder, LIST), 'utf8'));
    return list.map((file) => ({ ...file, copy: file.copy && path.join(folder, file.copy) }));
  }

  #save = (owner, id, list) =>
    writeFile(path.join(this.#folder(owner, id), LIST), JSON.stringify(list.map((file) => ({ ...file, copy: file.copy && path.basename(file.copy) })), null, 2));

  /** Copies what is in these files now. Resolves with an id for them once all of it is on disk. */
  async keep(owner, files) {
    let id = Date.now();
    while (existsSync(this.#folder(owner, String(id)))) id++;
    id = String(id);
    const folder = this.#folder(owner, id);
    await mkdir(folder, { recursive: true });
    try {
      const list = [];
      for (const [n, file] of files.entries()) {
        const copy = `${n + 1} ${path.basename(file)}`;
        const there = await copyFile(file, path.join(folder, copy)).then(
          () => true,
          (error) => {
            if (isGone(error)) return false;
            throw error;
          },
        );
        list.push({ path: file, copy: there ? copy : null });
      }
      await this.#save(owner, id, list);
      return id;
    } catch (error) {
      await rm(folder, { recursive: true, force: true }).catch(() => {});
      throw new Error('The files could not be copied first, so nothing was changed.', { cause: error });
    }
  }

  /** Which files are different now, and which are still the same. The copies of those go. */
  async compare(owner, id) {
    const changed = [];
    const same = [];
    for (const file of await this.#list(owner, id)) ((await isSame(file)) ? same : changed).push(file);
    if (same.length) await this.#save(owner, id, changed);
    for (const { copy } of same) if (copy) await rm(copy, { force: true });
    return { changed: changed.map((file) => file.path), left: same.map((file) => file.path) };
  }

  /** Puts all of them back, or none. Resolves with the id of new copies: what was in the files until now. */
  async put(owner, id) {
    const list = await this.#list(owner, id);
    const now = await this.keep(owner, list.map((file) => file.path));
    const failed = await restore(list);
    if (!failed.length) {
      await this.drop(owner, id);
      return now;
    }
    const stuck = await restore(await this.#list(owner, now));
    if (stuck.length) {
      throw new Error(`Only some of the files were put back, not ${namesOf(stuck)}. Copies of all of them are in ${path.join(this.#dir, path.basename(owner))}.`);
    }
    await this.drop(owner, now);
    throw new Error(`${namesOf(failed)} could not be written, so nothing was changed. Close anything that has it open and try again.`);
  }

  drop = (owner, id) => rm(this.#folder(owner, id), { recursive: true, force: true }).catch(() => {}); // it goes with the old ones

  /** The folder with an agent's copies, or null when there is none. */
  release(owner) {
    const folder = path.join(this.#dir, path.basename(owner));
    return existsSync(folder) ? folder : null;
  }

  /** Which agents have copies here. */
  owners() {
    return existsSync(this.#dir) ? readdirSync(this.#dir) : [];
  }

  /** Lets go of an agent's old copies. */
  async trim(owner, now = Date.now()) {
    for (const id of await readdir(path.join(this.#dir, path.basename(owner)))) {
      const { mtimeMs } = await stat(this.#folder(owner, id));
      if (now - mtimeMs > KEPT_FOR) await this.drop(owner, id);
    }
  }
}

async function isSame({ path: file, copy }) {
  const [now, kept] = await Promise.all([contentOf(file), copy ? readFile(copy) : null]);
  return now && kept ? now.equals(kept) : now === kept;
}

/** Resolves with the files that could not be written. */
async function restore(list) {
  const failed = [];
  for (const file of list) {
    try {
      if (await isSame(file)) continue; // and it may well be one that cannot be written
      if (file.copy) {
        await mkdir(path.dirname(file.path), { recursive: true });
        await copyFile(file.copy, file.path);
      } else {
        await rm(file.path, { force: true });
      }
    } catch {
      failed.push(file.path);
    }
  }
  return failed;
}
