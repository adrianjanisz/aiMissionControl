import { existsSync, readdirSync, renameSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/** A name Windows accepts as a folder. */
export function folderName(name) {
  const clean = String(name)
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
    .replace(/[. ]+$/, '');
  return !clean || RESERVED.test(clean) ? `Agent ${clean}`.trim() : clean;
}

/** Makes a new folder for an agent. Never reuses one that is already there. */
export async function makeFolder(parent, name) {
  await mkdir(parent, { recursive: true });
  const base = folderName(name);
  for (let n = 1; n < 1000; n++) {
    const folder = path.join(parent, n === 1 ? base : `${base} ${n}`);
    try {
      await mkdir(folder);
      return folder;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  throw new Error('Could not find a free folder name.');
}

/** Gives an agent's folder a better name while it is still empty. Returns where it is now. */
export function renameEmptyFolder(folder, name) {
  try {
    if (readdirSync(folder).length > 0) return folder;
    const base = folderName(name);
    for (let n = 1; n < 1000; n++) {
      const better = path.join(path.dirname(folder), n === 1 ? base : `${base} ${n}`);
      if (existsSync(better)) continue;
      renameSync(folder, better);
      return better;
    }
  } catch {
    // Something has it open. The old name does no harm.
  }
  return folder;
}

/** Files that let a folder run commands through Claude's settings, looking upwards the way Claude does. */
export function folderSettings(cwd) {
  const found = [];
  let folder = path.resolve(cwd);
  for (;;) {
    for (const file of ['.claude/settings.json', '.claude/settings.local.json', '.mcp.json']) {
      if (existsSync(path.join(folder, file))) found.push(path.join(folder, file));
    }
    const parent = path.dirname(folder);
    if (parent === folder) return found;
    folder = parent;
  }
}
