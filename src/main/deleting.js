// Deleting a chat: what belongs to it on disk, and what is safe to take along.
import { existsSync } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const COUNT_LIMIT = 1_000;

const samePath = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

/** True when working in `inner` means working inside `outer`. */
export function isInside(inner, outer) {
  const step = path.relative(path.resolve(outer).toLowerCase(), path.resolve(inner).toLowerCase());
  return step === '' || (!step.startsWith('..') && !path.isAbsolute(step));
}

/** Only a real folder directly inside the app's own parent folder may ever be deleted. */
export async function isOwnFolder(parent, folder) {
  if (samePath(parent, folder) || !samePath(path.dirname(path.resolve(folder)), parent)) return false;
  const found = await lstat(folder).catch(() => null);
  return found !== null && found.isDirectory() && !found.isSymbolicLink();
}

/** How many files are in a folder. Links are counted but not followed, and it stops at 1000. */
export async function countFiles(folder) {
  let count = 0;
  const folders = [folder];
  while (folders.length && count < COUNT_LIMIT) {
    const next = folders.pop();
    for (const entry of await readdir(next, { withFileTypes: true }).catch(() => [])) {
      if (entry.isDirectory()) folders.push(path.join(next, entry.name));
      else count++;
    }
  }
  return Math.min(count, COUNT_LIMIT);
}

export const claudeHome = (env = process.env) => env.CLAUDE_CONFIG_DIR || path.join(homedir(), '.claude');

/**
 * Everything Claude Code keeps about these conversations. With `folderGone`, also its notes about the folder,
 * as long as no other conversation is saved there.
 */
export async function claudeFiles(home, sessions, folderGone = false) {
  const ids = sessions.filter((id) => UUID.test(id));
  const found = [];
  const projects = path.join(home, 'projects');
  for (const project of await readdir(projects, { withFileTypes: true }).catch(() => [])) {
    if (!project.isDirectory()) continue;
    const dir = path.join(projects, project.name);
    const names = await readdir(dir).catch(() => []);
    const ours = names.filter((name) => ids.includes(path.basename(name, '.jsonl')));
    if (!ours.length) continue;
    const others = names.some((name) => name.endsWith('.jsonl') && !ours.includes(name));
    if (folderGone && !others) found.push(dir);
    else found.push(...ours.map((name) => path.join(dir, name)));
  }
  for (const store of ['file-history', 'session-env', 'tasks']) {
    for (const id of ids) {
      const item = path.join(home, store, id);
      if (existsSync(item)) found.push(item);
    }
  }
  return found;
}

/** Windows keeps a folder locked until the program that ran in it is really gone, so this tries for a while. */
export async function trashPatiently(trash, item, { patience = 9_000, pause = 400 } = {}) {
  const giveUp = Date.now() + patience;
  while (existsSync(item)) {
    try {
      return await trash(item);
    } catch (error) {
      if (Date.now() > giveUp) throw error;
      await new Promise((done) => setTimeout(done, pause));
    }
  }
}
