// What was said before Claude Code shortened ("compacted") a chat. The SDK only gives what came after, but the file
// still has all of it. A file can be over 100 MB, so this remembers where each shortening is, and then takes apart one
// stretch between two of them at a time. Everything is read in slices, so the window never waits for it.
import { open, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { changeMade } from './changes.js';
import { saidIn } from './history.js';

const SLICE = 1024 * 1024; // bytes. Taking one apart takes a few ms
const LAST_SLICE = 64 * 1024; // nearly always enough to find what was said last
const LOOKS = 8; // files that are read at the same time
const NEWLINE = 10;

const BREAK = Buffer.from('"compact_boundary"');
const SUMMARY = Buffer.from('"isCompactSummary":true');
const EDITS = [Buffer.from('"structuredPatch":['), Buffer.from('"old_source":')]; // the results of steps that changed a file

// The lines a conversation is made of. The others are Claude Code's own bookkeeping, and most of a file.
const TALK = new Set(['user', 'assistant', 'system', 'attachment', 'progress', 'queue-operation', 'host-row']);

export class ChatFiles {
  #projects;
  #messages;
  // chat id -> { file, size, breaks, edits }: how far the file was read, where it was shortened, and where the results of edits are
  #maps = new Map();
  #looking = new Map(); // chat id -> the look at its file that is going on
  #used = new Map(); // chat id -> { stamp, file, at }: when something was last said in it

  /**
   * home      Claude Code's own folder, usually ~/.claude
   * messages  (chat id, lines of its file) => the conversation in them, as getSessionMessages gives it
   */
  constructor({ home = '', messages }) {
    this.#projects = path.join(home, 'projects');
    this.#messages = messages;
  }

  /**
   * The conversation that ends where `summary` begins: the id of the message Claude Code put in its place. It goes back
   * to the summary before that one, which then comes first, or to the start of the chat.
   */
  async before(id, summary) {
    try {
      return await this.#stretch(id, summary);
    } catch (error) {
      if (!this.#maps.delete(id)) throw error;
      return this.#stretch(id, summary); // the file was moved or written again, so look once more
    }
  }

  async #stretch(id, summary) {
    const map = await this.#look(id);
    let at = map.breaks.findIndex((entry) => entry.summary === summary);
    if (at < 0) throw new Error('The older messages are not in the file of this chat.');
    let lines = [];
    let rows = [];
    let end = map.breaks[at].start;
    // Going back to an earlier message can leave a stretch that does not begin with a summary. Then it goes on further up.
    while (at >= 0 && !rows[0]?.isCompactSummary) {
      at -= 1;
      const { start, uuid } = at < 0 ? { start: 0, uuid: '' } : map.breaks[at];
      const more = await readLines(map.file, start, end);
      if (uuid && more[0]?.uuid !== uuid) throw new Error('The file of this chat has changed.');
      lines = more.concat(lines);
      rows = await this.#messages(id, lines);
      end = start;
    }
    return withChanges(rows, lines);
  }

  /** Adds what each edit did (`change`) to the newest messages, because the SDK leaves that out. */
  async withEdits(id, rows) {
    const { file, edits } = await this.#look(id);
    const oldest = rows.find((row) => !row.isCompactSummary)?.timestamp ?? '';
    const lines = [];
    for (const edit of edits.toReversed()) {
      if (!edit.line) {
        const [{ uuid, timestamp, toolUseResult } = {}] = await readLines(file, edit.start, edit.end);
        edit.line = { uuid, timestamp, change: changeMade(toolUseResult) }; // the rest of it can be whole files
      }
      if (edit.line.timestamp < oldest) break;
      lines.push(edit.line);
    }
    return withChanges(rows, lines);
  }

  /**
   * When you or Claude last said something in each of these chats, in ms, or 0 when that is not known. The date of the file
   * says less: a new name, another setting or only opening the chat change it too. chats: { id, stamp }, and only one with
   * another stamp than the last time is read again.
   */
  async lastSaid(chats) {
    const news = chats.filter(({ id, stamp }) => this.#used.get(id)?.stamp !== stamp);
    const files = news.some(({ id }) => !this.#used.get(id)?.file) ? await this.#all() : new Map();
    const look = async ({ id, stamp }) => {
      const before = this.#used.get(id);
      const read = async (file) => ({ stamp, file, at: file ? await lastSaidIn(file) : 0 });
      // It can have moved to another folder since then.
      const now = await read(before?.file || files.get(id)).catch(async () => read(await this.#find(id))).catch(() => ({ stamp, file: '', at: 0 }));
      this.#used.set(id, { ...now, at: now.at || before?.at || 0 });
    };
    // The first time there can be a thousand of them, too many to have open all at once.
    const left = [...news];
    await Promise.all(Array.from({ length: LOOKS }, async () => { while (left.length) await look(left.shift()); }));
    return chats.map(({ id }) => this.#used.get(id)?.at ?? 0);
  }

  /** Where every chat is: id -> its file. Quicker than looking for them one by one. */
  async #all() {
    const files = new Map();
    const twice = new Set();
    for (const project of await readdir(this.#projects).catch(() => [])) {
      for (const name of await readdir(path.join(this.#projects, project)).catch(() => [])) {
        if (!name.endsWith('.jsonl')) continue;
        const id = name.slice(0, -'.jsonl'.length);
        if (files.has(id)) twice.add(id);
        files.set(id, path.join(this.#projects, project, name));
      }
    }
    for (const id of twice) files.set(id, await this.#find(id));
    return files;
  }

  /** The map of a chat's file, with whatever was added since the last time. */
  #look(id) {
    if (!this.#looking.has(id)) this.#looking.set(id, this.#survey(id).finally(() => this.#looking.delete(id)));
    return this.#looking.get(id);
  }

  async #survey(id) {
    let map = this.#maps.get(id);
    const now = map && (await stat(map.file).catch(() => null));
    if (!now || now.size < map.size) map = { file: await this.#find(id), size: 0, breaks: [], edits: [] };
    this.#maps.set(id, map);
    await survey(map);
    return map;
  }

  /** A chat moves to another folder when Claude goes on in one. */
  async #find(id) {
    let newest = null;
    for (const project of await readdir(this.#projects).catch(() => [])) {
      const file = path.join(this.#projects, project, `${id}.jsonl`);
      const found = await stat(file).catch(() => null);
      if (found && !(newest?.mtimeMs > found.mtimeMs)) newest = { file, mtimeMs: found.mtimeMs };
    }
    if (!newest) throw new Error('The file of this chat is gone.');
    return newest.file;
  }
}

/** When something was last said in a chat's file, found from its end. */
async function lastSaidIn(file) {
  const handle = await open(file, 'r');
  try {
    let { size: end } = await handle.stat();
    let rest = Buffer.alloc(0); // the end of a line that began further up
    for (let slice = LAST_SLICE; end > 0; slice = Math.min(slice * 4, SLICE)) {
      const from = Math.max(0, end - slice);
      const { buffer, bytesRead } = await handle.read(Buffer.allocUnsafe(end - from), 0, end - from, from);
      const data = Buffer.concat([buffer.subarray(0, bytesRead), rest]);
      const first = from === 0 ? 0 : data.indexOf(NEWLINE) + 1 || data.length;
      for (let to = data.length; to > first; ) {
        const start = to < 2 ? first : Math.max(first, data.lastIndexOf(NEWLINE, to - 2) + 1);
        const at = isTalk(data, start) ? saidIn(parse(data, start, to)) : 0;
        if (at) return at;
        to = start;
      }
      rest = data.subarray(0, first);
      end = from;
    }
    return 0;
  } finally {
    await handle.close();
  }
}

/** Finds the places that matter in what is new in a file, without taking the rest apart. */
async function survey(map) {
  const { size } = await stat(map.file);
  for await (const { data, start } of slices(map.file, map.size, size)) {
    for (const from of linesWith(data, BREAK, SUMMARY)) {
      const line = parse(data, from, data.indexOf(NEWLINE, from));
      if (line?.isSidechain) continue;
      if (line?.subtype === 'compact_boundary') map.breaks.push({ start: start + from, uuid: line.uuid, summary: '' });
      else if (line?.isCompactSummary && map.breaks.length) map.breaks.at(-1).summary ||= line.uuid;
    }
    for (const from of linesWith(data, ...EDITS)) map.edits.push({ start: start + from, end: start + data.indexOf(NEWLINE, from) + 1, line: null });
    map.size = start + data.length;
  }
}

/** Where the lines begin that have one of these texts in them, in order. */
function linesWith(data, ...texts) {
  const found = new Set();
  for (const text of texts) {
    for (let at = data.indexOf(text); at >= 0; at = data.indexOf(text, at + text.length)) found.add(data.lastIndexOf(NEWLINE, at) + 1);
  }
  return [...found].sort((a, b) => a - b);
}

/** Whole lines, a slice at a time. A last line that is still being written is left for the next time. */
async function* slices(file, from, to) {
  const handle = await open(file, 'r');
  try {
    const piece = Buffer.allocUnsafe(Math.min(SLICE, to - from));
    let rest = Buffer.alloc(0);
    for (let at = from; at < to; ) {
      const { bytesRead } = await handle.read(piece, 0, Math.min(piece.length, to - at), at);
      if (!bytesRead) return;
      const end = piece.lastIndexOf(NEWLINE, bytesRead - 1) + 1;
      if (end) yield { data: Buffer.concat([rest, piece.subarray(0, end)]), start: at - rest.length };
      rest = Buffer.concat([end ? Buffer.alloc(0) : rest, piece.subarray(end, bytesRead)]);
      at += bytesRead;
    }
  } finally {
    await handle.close();
  }
}

async function readLines(file, from, to) {
  const lines = [];
  for await (const { data } of slices(file, from, to)) {
    for (let at = 0; at < data.length; ) {
      const end = data.indexOf(NEWLINE, at) + 1;
      const line = isTalk(data, at) && parse(data, at, end);
      if (line) lines.push(line);
      at = end;
    }
  }
  return lines;
}

function isTalk(data, at) {
  const type = /^\{"type":"([\w-]+)"/.exec(data.toString('latin1', at, at + 60))?.[1];
  return !type || TALK.has(type);
}

function parse(data, from, to) {
  try {
    return JSON.parse(data.toString('utf8', from, to));
  } catch {
    return null; // a crash can leave half a line behind
  }
}

function withChanges(rows, lines) {
  const byId = new Map(lines.map((line) => [line.uuid, line]));
  return rows.map((row) => {
    const line = byId.get(row.uuid);
    const change = line && (line.change ?? changeMade(line.toolUseResult));
    return change ? { ...row, change } : row;
  });
}
