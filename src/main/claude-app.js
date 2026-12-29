// What the Claude app itself says about its Claude Code chats: which ones it lists, their titles, and which are
// archived. It keeps one small file per chat. That is not an official interface, so it is only ever read, and
// anything unexpected means "unknown", never "gone".
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';

const FOLDER = 'claude-code-sessions';
const MODEL = /^[a-z][\w.[\]-]{0,80}$/i;

/** The places the app may keep its data in. Newer versions use the first. */
export async function appData(env = process.env) {
  const shared = env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'Claude-Data') : '';
  const inside = shared ? await readdir(shared).catch(() => []) : [];
  return [...inside.map((name) => path.join(shared, name)), ...(env.APPDATA ? [path.join(env.APPDATA, 'Claude')] : [])];
}

export class ClaudeApp {
  #places;
  #read = new Map(); // file -> { stamp, entry }, because the files are big and seldom change

  /** places: async () => folders, as from appData() */
  constructor(places = appData) {
    this.#places = places;
  }

  /**
   * chat id -> { title, mode, model, effort, createdAt, archived, side, before }, or null when the app cannot be asked. `side` is a side chat,
   * which the app only shows inside the chat it was opened from. `before` are the ids of older copies: going back to an
   * earlier message there starts a new file and leaves the old one behind.
   */
  async chats() {
    try {
      const chats = new Map();
      for (const place of await this.#places()) {
        const folder = path.join(place, FOLDER);
        const files = await readdir(folder, { recursive: true }).catch(() => []);
        for (const file of files.filter((name) => /^local_.+\.json$/.test(path.basename(name)))) {
          const { id, ...chat } = await this.#entry(path.join(folder, file));
          if (id) chats.set(id, chat);
        }
      }
      return chats.size ? chats : null; // none at all is more likely a new place than an empty app
    } catch (error) {
      console.error(`Could not read the Claude app's list: ${error.message}`);
      return null;
    }
  }

  async #entry(file) {
    const { mtimeMs, size } = await stat(file);
    const stamp = `${mtimeMs}/${size}`;
    if (this.#read.get(file)?.stamp === stamp) return this.#read.get(file).entry;
    const saved = JSON.parse(await readFile(file, 'utf8'));
    const entry = {
      id: typeof saved.cliSessionId === 'string' ? saved.cliSessionId : '', // none before the first message
      title: typeof saved.title === 'string' ? saved.title : '',
      mode: typeof saved.permissionMode === 'string' ? saved.permissionMode : '',
      model: MODEL.test(saved.model ?? '') ? saved.model : '', // the full name, as in Model.id
      effort: typeof saved.effort === 'string' ? saved.effort : '',
      createdAt: Number.isFinite(saved.createdAt) ? saved.createdAt : 0,
      archived: saved.isArchived === true,
      side: saved.spawnedFrom?.btw === true && saved.lineageDetached !== true, // detached: moved out, so a normal chat
      before: Array.isArray(saved.priorCliSessionIds) ? saved.priorCliSessionIds.filter((id) => typeof id === 'string') : [],
    };
    this.#read.set(file, { stamp, entry });
    return entry;
  }
}
