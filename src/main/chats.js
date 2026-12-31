// The chats Claude Code keeps on this PC. The Claude app, the terminal and this app all use the same ones.
import { execFile, spawn } from 'node:child_process';
import { createReadStream, watch } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { ChatFiles } from './older.js';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const REST = 1_000; // the least time between two looks at the chats
const OPEN_REST = 400; // the same for which ones are open. That changes seldom, and has to show at once

/** chat id -> what is going on there. A chat that is open more than once counts as the busiest of them. */
export function busiest(rows) {
  const order = ['idle', 'waiting', 'busy'];
  const open = new Map();
  for (const { sessionId: id, status } of rows) if (order.indexOf(status) >= order.indexOf(open.get(id))) open.set(id, status);
  return open;
}

export class ClaudeChats {
  #sdk;
  #claude;
  #env;
  #home;
  #app;
  #files;
  #folders = new Map(); // chat id -> its folder, for the ones the SDK does not know it of

  /**
   * sdk     listSessions, getSessionInfo, getSessionMessages and renameSession
   * claude  the Claude Code program, and env what it runs with
   * home    Claude Code's own folder, usually ~/.claude
   * app     what the Claude app says about its chats, see claude-app.js
   */
  constructor({ sdk, claude, env, home, app }) {
    this.#sdk = sdk;
    this.#claude = claude;
    this.#env = env;
    this.#home = home;
    this.#app = app;
    // The SDK also works out the conversation from lines it is given, so it means the same everywhere.
    const given = (lines) => ({ append: async () => {}, load: async () => lines });
    this.#files = new ChatFiles({ home, messages: (id, lines) => sdk.getSessionMessages(id, { sessionStore: given(lines) }) });
  }

  /**
   * Every chat there is. byPerson: not started by a program. listed: the Claude app shows it, or null when that is
   * not known. mode, model, effort: what it is on there, or ''. before: ids of older copies of the same chat, which are left out. So are side chats.
   * updatedAt: when its file changed. usedAt: when something was last said in it, or 0 when that is not known.
   */
  async list() {
    const [all, own, inApp] = await Promise.all([
      this.#sdk.listSessions(),
      this.#sdk.listSessions({ includeProgrammatic: false }),
      this.#app?.chats() ?? null,
    ]);
    const byPerson = new Set(own.map((entry) => entry.sessionId));
    const replaced = new Set([...(inApp?.values() ?? [])].flatMap((chat) => chat.before).filter((id) => !inApp.has(id)));
    const shown = all.filter(({ sessionId: id }) => !replaced.has(id) && !inApp?.get(id)?.side);
    const used = await this.#files.lastSaid(shown.map((entry) => ({ id: entry.sessionId, stamp: entry.lastModified })));
    const chats = await Promise.all(
      shown.map(async (entry, n) => {
        const there = inApp?.get(entry.sessionId);
        return {
          id: entry.sessionId,
          title: entry.customTitle || there?.title || entry.summary || '',
          cwd: entry.cwd ?? (await this.#folderOf(entry.sessionId)),
          mode: there?.mode ?? '',
          model: there?.model ?? '',
          effort: there?.effort ?? '',
          createdAt: there?.createdAt || entry.createdAt || entry.lastModified, // a copy starts with its original's date
          updatedAt: entry.lastModified,
          usedAt: used[n],
          archived: entry.archived === true || there?.archived === true,
          byPerson: byPerson.has(entry.sessionId),
          listed: inApp && there !== undefined,
          before: there?.before ?? [],
        };
      }),
    );
    return chats.filter((chat) => chat.cwd);
  }

  /** The SDK only looks at the first part of the file, and a big picture can push the folder out of it. */
  async #folderOf(id) {
    if (this.#folders.has(id)) return this.#folders.get(id);
    let folder = '';
    const projects = path.join(this.#home, 'projects');
    for (const project of await readdir(projects).catch(() => [])) {
      const lines = createInterface({ input: createReadStream(path.join(projects, project, `${id}.jsonl`)) });
      try {
        for await (const line of lines) {
          const found = /"cwd":("(?:[^"\\]|\\.)*")/.exec(line);
          if (!found) continue;
          folder = JSON.parse(found[1]);
          break;
        }
      } catch {
        // Not in this one.
      }
      if (folder) break;
    }
    this.#folders.set(id, folder);
    return folder;
  }

  /** When the chat last changed, or 0 when it is gone. */
  changedAt = async (id, cwd) => (await this.#sdk.getSessionInfo(id, { dir: cwd }))?.lastModified ?? 0;

  /** What was said since Claude Code last shortened the chat, or all of it. Then it begins with a summary (isCompactSummary). */
  async read(id, cwd) {
    const rows = await this.#sdk.getSessionMessages(id, { dir: cwd });
    return this.#files.withEdits(id, rows).catch(() => rows); // what an edit did is nice to have, no more
  }

  /** What was said before that summary, up to the one before it. */
  before = (id, summary) => this.#files.before(id, summary);

  rename = (id, title, cwd) => this.#sdk.renameSession(id, title, { dir: cwd });

  /** Which chats are open in other Claude windows: id -> 'busy', 'waiting' (for the user) or 'idle'. */
  open() {
    return new Promise((done, fail) => {
      execFile(this.#claude, ['agents', '--json'], { env: this.#env, windowsHide: true, timeout: 15_000 }, async (error, stdout) => {
        try {
          const rows = JSON.parse(stdout).filter((row) => row.sessionId && row.status);
          const ours = await Promise.all(rows.map((row) => row.status === 'idle' && this.#isProgram(row.pid)));
          done(busiest(rows.filter((_, n) => !ours[n])));
        } catch {
          fail(error ?? new Error('Claude did not say which chats are open.'));
        }
      });
    });
  }

  /** The chats that run here are on that list too. The list does not say so, but Claude Code's note about the process does. */
  async #isProgram(pid) {
    try {
      return /^sdk/.test(JSON.parse(await readFile(path.join(this.#home, 'sessions', `${pid}.json`), 'utf8')).entrypoint);
    } catch {
      return false; // then it counts as another window
    }
  }

  /** Opens a chat in the Claude app. It is the same chat there, not a copy. */
  handOver(id, cwd) {
    if (!UUID.test(id)) return Promise.reject(new Error('That chat has no valid id.'));
    return new Promise((done, fail) => {
      // Claude only does this from a console, so it gets one that nobody sees.
      const conhost = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'conhost.exe');
      const run = spawn(conhost, ['--headless', this.#claude, '--desktop', '--resume', id], {
        cwd, env: this.#env, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
      });
      let said = '';
      run.stdout.on('data', (part) => (said = (said + part).slice(-4_000)));
      const timer = setTimeout(() => run.kill(), 20_000);
      run.on('error', () => {
        clearTimeout(timer);
        fail(new Error('Claude could not be started.'));
      });
      run.on('exit', (code) => {
        clearTimeout(timer);
        if (code === 0) done();
        else fail(new Error(plain(said) || 'The Claude app did not answer.'));
      });
    });
  }

  /**
   * Calls onChats when a chat may have changed and onOpen when one may have been opened, closed or put to work.
   * look() asks again by hand, for when Claude Code had no folder to watch yet.
   */
  follow({ onChats, onOpen }) {
    const runs = { projects: paced(onChats), sessions: paced(onOpen, OPEN_REST, 1) };
    const watchers = new Map();
    const look = () => {
      for (const [folder, run] of Object.entries(runs)) {
        run();
        if (watchers.has(folder)) continue;
        try {
          const watcher = watch(path.join(this.#home, folder), { recursive: true }, () => run());
          watchers.set(folder, watcher);
          watcher.on('error', () => {
            watcher.close();
            watchers.delete(folder);
          });
        } catch {
          // Claude Code has not been used here yet.
        }
      }
    };
    look();
    return { look, stop: () => watchers.forEach((watcher) => watcher.close()) };
  }
}

/** What a console program said, without its colours and cursor moves. */
export function plain(text) {
  return text
    .replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g, '')
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/[^\S\n]+/g, ' ')
    .trim();
}

/** Runs one at a time, and rests a multiple of the time it took, so a busy folder never keeps the app busy. */
export function paced(run, rest = REST, times = 10) {
  let running = false;
  let again = false;
  return async function next() {
    if (running) {
      again = true;
      return;
    }
    running = true;
    const from = performance.now();
    try {
      await run();
    } catch (error) {
      console.error(`Could not look at Claude's chats: ${error.message}`);
    }
    setTimeout(() => {
      running = false;
      if (!again) return;
      again = false;
      next();
    }, Math.max(rest, (performance.now() - from) * times)).unref?.();
  };
}
