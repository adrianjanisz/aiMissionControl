// Runs the agents. Each one is a long-lived Claude Code conversation in its own folder.
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { EFFORTS, nearestEffort } from '../renderer/efforts.js';
import { onlyReads, placesOf, withFiles } from './attached.js';
import { answerOf, Commands, whyNot } from './commands.js';
import { MODES as MODE_WORDS } from '../renderer/ui/words.js';
import { isInside } from './deleting.js';
import { asked, changeMade, settled } from './changes.js';
import { clip, describeTool, plainText, requestDetail, resultText } from './describe.js';
import { Helpers, listed } from './helpers.js';
import { isMadeUp, itemsFromRows, lastSaid, lastTime, rowsAfter, shortened, summaryOf, timeOf } from './history.js';
import { nameFromPrompt } from './naming.js';
import { askQuietly } from './quiet.js';
import { pictureName, splitPictures } from './pictures.js';
import { filesToUndo, isRefused, leftOf, placesIn, undoFiles, undoneNotice, wentBack } from './rewind.js';
import { whyWaiting } from './waiting.js';

export const MODES = ['default', 'acceptEdits', 'auto', 'plan'];

// What a chat takes over from the Claude app, and where it remembers what it last was there.
const FOLLOWED = {
  mode: { seen: 'appMode', known: (mode) => MODES.includes(mode) },
  model: { seen: 'appModel', known: (model) => model !== '' },
  effort: { seen: 'appEffort', known: (effort) => EFFORTS.includes(effort) },
};

// Until Claude has said which models the account has.
const ONLY_DEFAULT = [{ value: '', name: 'Default', description: 'Your account’s usual model', efforts: EFFORTS, older: false }];

const OUTPUT_LIMIT = 8_000; // characters of a tool's output kept in the transcript
const IDLE_CLOSE = 5 * 60_000; // a quiet agent's process is closed after this, and resumed on the next message
const END_PATIENCE = 2_000; // for background work to stop, and then for its Claude to go
const STOP_PATIENCE = 8_000; // how long Stop waits before closing the process
const UNDO_PATIENCE = 2 * 60_000; // for changing files back. Cutting that short would only undo some of them
const OLDER_ITEMS = 400; // how many older messages and steps the page gets at a time

/**
 * What was said before the messages an agent has. chat: whose file it is in. start: the summary those messages begin with.
 * summary: the one to go on reading before ('': that is all). items: read, but not all on the page yet. next: the summary
 * they begin with. shown: how many came from there so far.
 */
const pastOf = (chat, start) => ({ chat, start, summary: start, items: null, next: '', shown: 0 });

const ELSEWHERE = {
  busy: ['working', 'In the Claude app'],
  waiting: ['needs', 'In the Claude app'],
};

const NO_AUTO = 'Auto does not work with this model.';

const SIGNED_OUT = ['authentication_failed', 'oauth_org_not_allowed'];

/** Whose settings count: always the user's own, and the folder's only when that was agreed to. */
const sourcesOf = (trusted) => (trusted ? ['user', 'project', 'local'] : ['user']);

const lowerFirst = (text) => text.charAt(0).toLowerCase() + text.slice(1);

/** A stream of user messages that stays open until end() is called. */
function createInput() {
  const queue = [];
  let wake = () => {};
  let ended = false;
  return {
    /** id: what the message is called in Claude's file, so it is known there which one this was. */
    push(content, id) {
      queue.push({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, uuid: id });
      wake();
    },
    end() {
      ended = true;
      wake();
    },
    async *[Symbol.asyncIterator]() {
      for (;;) {
        if (queue.length) yield queue.shift();
        else if (ended) return;
        else await new Promise((done) => (wake = done));
      }
    },
  };
}

export class Engine extends EventEmitter {
  #agents = new Map();
  #query;
  #saves;
  #makeFolder;
  #renameFolder;
  #trustFolder;
  #disk;
  #chats;
  #pictures;
  #attached;
  #copies;
  #options;
  #idleClose;
  #closingTime;
  #models = ONLY_DEFAULT;
  #commands;
  #watched = null; // id of the agent on screen

  /**
   * query        the SDK's query(), or a stand-in for tests
   * saves        see saves.js
   * makeFolder   (name) => new folder path
   * renameFolder (folder, name) => where the folder is now. Only called before Claude has worked in it
   * trustFolder  (cwd) => may this folder's own Claude settings be used?
   * disk         what deleting may do: { isOwn(folder), count(folder), claudeFiles(sessions, folderGone), trash(path) }
   * chats        the chats Claude Code keeps on this PC, see chats.js
   * pictures     where the pictures in the chats are kept, see pictures.js
   * attached     the other files that go along with a message, see attached.js
   * copies       where files are kept before they are changed back, see copies.js
   * options      passed on to every query (env, executable)
   *
   * Emits 'event' with the events in docs/CONTRACT.md, 'signed-out', and 'limit' with what a chat hears about the plan's limits.
   */
  constructor({ query, saves, makeFolder, renameFolder = (folder) => folder, trustFolder = async () => true, disk = null, chats = null, pictures = null, attached = null, copies = null, options = {}, idleClose = IDLE_CLOSE, closingTime = 1_500 }) {
    super();
    this.#query = query;
    this.#saves = saves;
    this.#makeFolder = makeFolder;
    this.#renameFolder = renameFolder;
    this.#trustFolder = trustFolder;
    this.#disk = disk;
    this.#chats = chats;
    this.#pictures = pictures;
    this.#attached = attached;
    this.#copies = copies;
    this.#options = options;
    this.#idleClose = idleClose;
    this.#closingTime = closingTime;
    this.#commands = new Commands((cwd, trusted) =>
      askQuietly(query, { ...options, cwd, settingSources: sourcesOf(trusted) }, (chat) => chat.supportedCommands()),
    );
    for (const saved of saves.loadAgents()) this.#restore(saved);
    this.#tidyFiles().catch((error) => console.error(`Could not tidy the pictures and files: ${error.message}`));
  }

  // ---- What the window can ask for ----

  list = () => [...this.#agents.values()].filter((agent) => !isAway(agent)).map((agent) => this.#view(agent));

  transcript = (id) => this.#items(this.#get(id));

  /** The agent on screen, or null. Its chat is kept up to date with what happens to it elsewhere. */
  async watch(id) {
    this.#watched = id;
    if (id === null) return;
    const agent = this.#get(id);
    try {
      await this.#catchUp(agent);
    } catch (error) {
      // What is already on the page stays there.
      if (agent.imported && !agent.loaded) throw error;
      console.error(`Could not read a chat: ${error.message}`);
    }
    await agent.fetching?.catch(() => {}); // so the transcript has it, whoever asked for it
  }

  /**
   * The part of the chat before what was shown so far. Claude Code keeps that out of sight once it has shortened a
   * chat. A chat that was made here has everything in its own transcript.
   */
  async older(id) {
    const agent = this.#get(id);
    if (agent.imported && !agent.loaded) await this.#catchUp(agent);
    agent.fetching ??= this.#fetchOlder(agent).finally(() => {
      agent.fetching = null;
    });
    return agent.fetching;
  }

  async #fetchOlder(agent) {
    const { past } = agent;
    while (this.#chats && past?.summary) {
      if (!past.items) {
        const rows = await this.#chats.before(past.chat, past.summary);
        if (agent.past !== past) return { items: [], more: true }; // it went on in another file meanwhile
        // Claude keeps the last few messages next to its summary, so those are on the page already.
        const shown = new Set(this.#items(agent).map((item) => item.id));
        past.items = itemsFromRows(rows, { cwd: agent.cwd, keep: this.#keep(agent) }).filter((item) => !shown.has(item.id));
        past.next = summaryOf(rows);
      }
      const items = past.items.splice(-OLDER_ITEMS);
      if (!past.items.length) Object.assign(past, { summary: past.next, items: null });
      if (!items.length) continue;
      this.#items(agent).unshift(...items);
      past.shown += items.length;
      return { items, more: past.summary !== '' };
    }
    return { items: [], more: false };
  }

  models = () => this.#models;

  setModels(models) {
    this.#models = models.length ? models : ONLY_DEFAULT;
    this.emit('event', { type: 'models' });
    // Now it is known which one on the list each chat uses.
    for (const agent of this.#agents.values()) {
      if (!isAway(agent) && this.#modelOf(agent) !== agent.model) this.emit('event', { type: 'agent', agent: this.#view(agent) });
    }
  }

  /** What "/" can do in this chat. */
  async commands(id) {
    const agent = this.#get(id);
    if (!existsSync(agent.cwd)) throw new Error(`Its folder is gone: ${agent.cwd}`);
    return this.#commands.of(agent.cwd, agent.trusted === true, agent.live?.query);
  }

  /** Without a prompt the chat just opens. Without a name either, the first message will name it. */
  async create({ name = '', prompt = '', cwd = '', mode = 'default', model = '', effort = '' }) {
    const text = prompt.trim();
    if (whyNot(text)) throw new Error(whyNot(text));
    const known = clip(name.replace(/\s+/g, ' ').trim() || nameFromPrompt(text), 60);
    const title = known || 'New agent';
    if (!MODES.includes(mode)) throw new Error('Unknown permission mode.');
    const { efforts } = this.#model(model);
    if (effort) this.#checkEffort(efforts, effort);
    if (cwd && [...this.#agents.values()].some((other) => other.leaving && isInside(cwd, other.cwd))) {
      throw new Error('That folder is being deleted right now.');
    }
    const trusted = cwd ? await this.#trustFolder(cwd) : true;
    const folder = cwd || (await this.#makeFolder(title));
    const sharing = [...this.#agents.values()].find((other) => other.cwd.toLowerCase() === folder.toLowerCase());

    const now = Date.now();
    const agent = this.#blank({
      id: randomUUID(), name: title, unnamed: !known, cwd: folder, made: !cwd, mode, model, effort: nearestEffort(effort, efforts), trusted,
      createdAt: now, updatedAt: now, turns: 0, sessionId: '', sessions: [], syncedAt: now,
    });
    agent.items = [];
    this.#agents.set(agent.id, agent);
    this.#changed(agent);
    if (sharing) {
      this.#note(agent, 'info', `"${sharing.name}" works in this folder too. They can overwrite each other's changes.`);
    }
    if (text) await this.send(agent.id, text);
    return this.#view(agent);
  }

  /** `pictures` are ids from addPicture(), and `files` from addFile(). */
  async send(id, text, pictures = [], files = []) {
    const agent = this.#get(id);
    const message = String(text).trim();
    if (!message && !pictures.length && !files.length) return;
    if (whyNot(message)) throw new Error(whyNot(message));
    const shown = pictures.map((picture) => this.#picture(agent, picture));
    const blocks = pictures.map((picture) => this.#pictures.block(id, picture));
    const given = files.map((file) => this.#attached.look(this.#file(agent, file)));
    if (agent.shared && agent.state !== 'working') {
      agent.claiming ??= this.#claim(agent).finally(() => {
        agent.claiming = null;
      });
      await agent.claiming;
    }
    if (agent.rewound && !agent.live) await this.#checkRewound(agent);
    if (agent.closing) await agent.closing; // two of them would write to the same chat
    this.#get(id); // it may have gone in the meantime
    if (agent.leaving) throw new Error('This chat is being deleted.');
    this.#checkFilesDone(agent);
    if (agent.unnamed) this.#nameAfter(agent, message);
    agent.usedAt = Date.now();
    const item = { id: randomUUID(), kind: 'user', text: message, ...(shown.length && { pictures: shown }), ...(given.length && { files: given }), at: agent.usedAt };
    this.#put(agent, item);
    if (given.length) agent.given = [...new Set([...agent.given, ...placesOf(given)])];
    this.#sentDraft(agent, message, pictures, files);
    clearTimeout(agent.idleTimer);
    agent.live ??= this.#start(agent);
    // Claude reads a picture best when it comes before the words about it.
    const words = withFiles(message, given);
    agent.live.input.push(blocks.length ? [...blocks, ...(words ? [{ type: 'text', text: words }] : [])] : words, item.id);
    if (agent.state !== 'working') this.#set(agent, { state: 'working', activity: 'Thinking' });
  }

  /**
   * Starts Claude for this chat while the message is still being written, because that takes a moment. Nothing is sent.
   * Only when nothing has to be asked or decided first, and never for a chat that is still without a name: its folder
   * can change with the first message.
   */
  prepare(id) {
    const agent = this.#get(id);
    if (agent.rewinding) return;
    if (agent.live) return this.#rest(agent, agent.live); // it waits a while longer
    // After going back to an earlier message its chat has to be looked at first, see #checkRewound.
    const busy = agent.rewound || agent.closing || agent.claiming || agent.leaving || agent.elsewhere || agent.state === 'working';
    if (busy || agent.trusted === null || (agent.unnamed && agent.made) || !existsSync(agent.cwd)) return;
    agent.live = this.#start(agent);
    this.#rest(agent, agent.live);
  }

  /** Before a chat that other Claude windows also use goes on here. */
  async #claim(agent) {
    if (!existsSync(agent.cwd)) throw new Error(`Its folder is gone: ${agent.cwd}`);
    if (agent.trusted === null) {
      agent.trusted = await this.#trustFolder(agent.cwd);
      this.#saves.saveAgents(this.#saved);
    }
    const held = await this.#lookElsewhere(agent, 'Send it when that is done.');
    if (!held || !agent.rewound) return;
    this.#note(agent, 'info', this.#goApart(agent).trim());
    this.#keepItems(agent);
  }

  /** Two programs writing at once would lose messages, so this asks again right before. Resolves with whether it is open there. */
  async #lookElsewhere(agent, advice) {
    const open = await this.#chats.open();
    this.syncOpen(open);
    if (agent.elsewhere) throw new Error(`Claude is still working on this chat in the Claude app. ${advice}`);
    agent.changedAt = await this.#chats.changedAt(agent.sessionId, agent.cwd);
    await this.#catchUp(agent);
    return open.has(agent.sessionId);
  }

  #nameAfter(agent, message) {
    const title = nameFromPrompt(message);
    if (!title) return; // just a greeting. The next message may say more
    agent.name = title;
    agent.unnamed = false;
    const shared = [...this.#agents.values()].some((other) => other !== agent && isInside(other.cwd, agent.cwd));
    // Claude finds a chat again by its folder, so the folder only changes before the first turn.
    if (agent.made && !shared && !agent.live && !agent.sessionId) agent.cwd = this.#renameFolder(agent.cwd, title);
    this.#changed(agent);
  }

  async interrupt(id) {
    const agent = this.#get(id);
    const { live } = agent;
    if (!live || live.stopping || (agent.state !== 'working' && !agent.pendings.size)) return;
    if (agent.state !== 'working') {
      // The turn is over, so it is a helper that waits for an answer.
      const asking = [...agent.pendings.values()].map((pending) => pending.by).filter(Boolean);
      this.#dismiss(agent, 'The user stopped this.');
      await Promise.all(asking.map((helperId) => this.stopHelper(id, helperId)));
      return;
    }
    live.stopping = true;
    this.#set(agent, { activity: 'Stopping' });
    // What runs in the background goes on, and so do its questions.
    this.#dismiss(agent, 'The user stopped this turn.', (by) => !agent.helpers.isBehind(by));
    const force = setTimeout(() => {
      if (agent.live !== live || !live.stopping) return;
      const cut = agent.helpers.running;
      this.#close(agent);
      this.#stopped(agent);
      if (cut.length) this.#note(agent, 'info', `Claude did not react, so ${listed(cut)} had to stop too.`);
    }, STOP_PATIENCE);
    live.forceTimer = force;
    await live.query.interrupt().catch(() => {});
  }

  /** What a helper has done so far, or a command and what it has printed so far. */
  async helper(id, helperId) {
    const agent = this.#get(id);
    const task = agent.helpers.get(helperId);
    if (!task) throw new Error('It is done, and its steps are no longer kept.');
    return task.view.kind === 'helper' ? [...task.items] : [await this.#commandItem(agent, task)];
  }

  /** Ends one helper or background command. The rest of the chat goes on. */
  async stopHelper(id, helperId) {
    const agent = this.#get(id);
    if (!agent.helpers.isRunning(helperId)) return;
    agent.helpers.setStopping(helperId, true);
    try {
      await agent.live.query.stopTask(helperId);
    } catch {
      if (!agent.helpers.isRunning(helperId)) return; // it ended by itself in the meantime
      agent.helpers.setStopping(helperId, false);
      throw new Error('Claude could not stop it. Try again.');
    }
  }

  /** What was written in this chat and not sent yet. */
  draft = (id) => this.#get(id).draft;

  saveDraft(id, { text, pictures = [], files = [] }) {
    const agent = this.#get(id);
    agent.draft = { text, pictures: pictures.map((picture) => this.#picture(agent, picture)), files: files.map((file) => this.#file(agent, file)) };
    this.#saves.saveAgents(this.#saved);
  }

  /** Clears what has just been sent. Anything written since then stays. */
  #sentDraft(agent, message, ...sent) {
    const { text, pictures, files } = agent.draft;
    const left = (all) => all.filter(({ id }) => !sent.flat().includes(id));
    agent.draft = { text: text.trim() === message ? '' : text, pictures: left(pictures), files: left(files) };
    this.#saves.saveAgents(this.#saved);
  }

  // ---- Going back to an earlier message ----

  /** The ids of your messages Claude can go back to. None while it is at work. */
  async places(id) {
    const agent = this.#get(id);
    if (isAtWork(agent) || agent.elsewhere) return [];
    return (await this.#places(agent)).map((place) => place.id);
  }

  async #places(agent) {
    if (!agent.sessionId || !this.#chats) return [];
    if (agent.imported && !agent.loaded) await this.#catchUp(agent);
    const rows = await this.#chats.read(agent.sessionId, agent.cwd);
    return placesIn(leftOf(rows, agent.rewound).rows, this.#items(agent));
  }

  async #place(agent, itemId) {
    const place = (await this.#places(agent)).find((entry) => entry.id === itemId);
    if (!place) throw new Error('Claude cannot go back to this message any more.');
    return place;
  }

  /** What going back to this message would forget, and which files it could undo. Nothing changes yet. */
  async lookBack(id, itemId) {
    const agent = this.#get(id);
    this.#checkQuiet(agent);
    const place = await this.#place(agent, itemId);
    const [files, held] = await Promise.all([
      place.edits ? this.#withFiles(agent, (chat) => filesToUndo(chat, place.keepers)).catch(() => 'unknown') : null,
      agent.shared && place.before !== '' ? this.#chats.open().then((open) => open.has(agent.sessionId), () => false) : false,
    ]);
    const items = this.#items(agent);
    const gone = items.slice(items.findIndex((item) => item.id === place.id));
    const count = (kind) => gone.filter((item) => item.kind === kind).length;
    return {
      messages: count('user'), steps: count('tool'), edits: place.edits, first: place.before === '', shared: agent.shared, held,
      files: files?.row ? { names: files.paths.map((file) => nearby(file, agent.cwd)), added: files.added, removed: files.removed, missed: files.missed } : null,
      unsure: files === 'unknown',
    };
  }

  /**
   * Claude forgets this message and everything after it. files: what it changed since then is undone too. Resolves with
   * what was in the message, for the message box. When something goes wrong nothing has changed.
   */
  async goBack(id, itemId, { files = false } = {}) {
    const agent = this.#get(id);
    this.#checkQuiet(agent);
    return this.#rewind(agent, async () => {
      const last = this.#items(agent).at(-1);
      const held = agent.shared && (await this.#lookElsewhere(agent, 'Go back when that is done.'));
      if (this.#items(agent).at(-1) !== last) throw new Error('Something new was said in this chat in the Claude app. Look at it first, then try again.');
      const place = await this.#place(agent, itemId);
      const undone = files && place.edits ? await this.#withFiles(agent, (chat) => undoFiles(chat, place.keepers, this.#copies, agent.id), UNDO_PATIENCE) : null;
      return this.#cutAt(agent, place, undone, held);
    });
  }

  /** Swaps what is in the files that were changed back for what was in them before that. The same again swaps it back. */
  async putBack(id, itemId) {
    const agent = this.#get(id);
    this.#checkQuiet(agent);
    await this.#rewind(agent, async () => {
      const item = this.#items(agent).find((other) => other.id === itemId);
      if (!item?.copies || !this.#copies.has(agent.id, item.copies)) throw new Error('The copies of these files are not there any more.');
      const copies = await this.#copies.put(agent.id, item.copies);
      this.#put(agent, { ...item, copies, back: !item.back, text: item.other, other: item.text });
    });
  }

  /** Nothing else can happen in the chat until `work` is done. */
  async #rewind(agent, work) {
    clearTimeout(agent.idleTimer);
    agent.rewinding = work();
    try {
      return await agent.rewinding;
    } finally {
      agent.rewinding = null;
      if (agent.live) this.#rest(agent, agent.live);
    }
  }

  #checkQuiet(agent) {
    if (agent.leaving) throw new Error('This chat is being deleted.');
    if (agent.state === 'working' || agent.claiming) throw new Error('It is still working. Wait until it is done, or stop it first.');
    if (agent.elsewhere) throw new Error('Claude is working on this chat in the Claude app. Wait until that is done.');
    this.#checkNothingRuns(agent);
    if (!existsSync(agent.cwd)) throw new Error(`Its folder is gone: ${agent.cwd}`);
  }

  /** Claude's copies of the files can only be had through a chat. Without an open one that is one that leaves no trace. */
  #withFiles(agent, what, patience) {
    if (agent.live) return what(agent.live.query);
    const options = { ...this.#options, cwd: agent.cwd, settingSources: [], resume: agent.sessionId, enableFileCheckpointing: true, persistSession: false };
    return askQuietly(this.#query, options, what, patience);
  }

  /** The chat now ends right before this place. Claude's own file keeps the rest. held: the Claude app has the chat open. */
  #cutAt(agent, place, undone, held) {
    const items = this.#items(agent);
    const gone = items.splice(items.findIndex((item) => item.id === place.id));
    items.push(...gone.filter((item) => item.copies)); // those files can still be put back
    const yours = gone.filter((item) => place.ids.includes(item.id));
    this.#close(agent);
    agent.syncedAt = Date.now();
    let apart = agent.shared ? ' The Claude app still shows it until you send a message here.' : '';
    if (place.before) {
      agent.rewound = { row: place.row, before: place.before, at: agent.syncedAt, ...(agent.rewound?.apart === agent.sessionId && { apart: agent.sessionId }) };
      if (held) apart = this.#goApart(agent);
    } else {
      // Claude cannot go on from nothing, so the next message starts a new chat.
      Object.assign(agent, { sessionId: '', rewound: null });
      apart = this.#leaveBehind(agent);
    }
    this.#note(agent, 'info', wentBack({ undone, edits: place.edits }) + apart);
    if (undone?.changed.length) this.#put(agent, { id: randomUUID(), kind: 'notice', tone: 'info', ...undoneNotice(undone, yours[0].text), at: Date.now() });
    Object.assign(agent, { state: 'idle', activity: '', memory: null });
    this.#keepItems(agent);
    this.#changed(agent);
    this.emit('event', { type: 'history', id: agent.id });
    const files = yours.flatMap((item) => item.files ?? []);
    for (const file of files) agent.added.set(file.id, file); // so they can be sent again
    return { text: yours.map((item) => item.text).filter(Boolean).join('\n\n'), pictures: yours.flatMap((item) => item.pictures ?? []), files };
  }

  /**
   * Claude Code only leaves the old way when the next message is written. If that has happened, going back again would
   * lose what was said since.
   */
  async #checkRewound(agent) {
    const { apart } = agent.rewound;
    if (apart === agent.sessionId) return; // it has no chat of its own yet
    const rows = await this.#chats.read(agent.sessionId, agent.cwd);
    if (rows.length && !rows.some((row) => row.uuid === agent.rewound?.row)) this.#landed(agent);
    else if (apart) agent.sessionId = apart; // it was cut off before there was anything in it
  }

  /**
   * The Claude app keeps a chat open for a while, and then only hears about what follows on from the last message it knows.
   * After going back that is not so: it would go on with what was taken back, and the file ends up the way it was left by
   * whoever closes it last. So the next message starts a copy up to here, as the Claude app itself does when you go back there.
   */
  #goApart(agent) {
    agent.rewound.apart = agent.sessionId;
    return this.#leaveBehind(agent);
  }

  #landed(agent) {
    agent.rewound = null;
    this.#saves.saveAgents(this.#saved);
  }

  // ---- Pictures ----

  /** Keeps a picture for the next message of this chat. */
  async addPicture(id, { name, data }) {
    const agent = this.#get(id);
    if (agent.leaving) throw new Error('This chat is being deleted.');
    const picture = await this.#pictures.add(id, { name, data });
    agent.added.set(picture.id, picture);
    return picture;
  }

  /** Takes one back that was not sent. */
  async removePicture(id, picture) {
    const agent = this.#get(id);
    agent.draft = { ...agent.draft, pictures: agent.draft.pictures.filter((other) => other.id !== picture) };
    this.#saves.saveAgents(this.#saved);
    const used = this.#items(agent).some((item) => item.pictures?.some((other) => other.id === picture));
    if (!used) await this.#pictures.drop(id, picture);
  }

  #picture = (agent, id) =>
    agent.added.get(id) ?? agent.draft.pictures.find((picture) => picture.id === id) ?? this.#pictures.look(agent.id, id);

  /** Saves the pictures in what Claude Code says about this chat. */
  #keep = (agent) => (block, name) => this.#pictures?.keep(agent.id, block, name) ?? null;

  // ---- Other files ----

  /** One that goes along with the next message of this chat. For what is in `file`, see attached.js. */
  async addFile(id, file) {
    const agent = this.#get(id);
    if (agent.leaving) throw new Error('This chat is being deleted.');
    const added = await this.#attached.add(id, file);
    agent.added.set(added.id, added);
    return added;
  }

  /** Takes one back that was not sent. Only a copy that was made here is deleted. */
  async removeFile(id, fileId) {
    const agent = this.#get(id);
    const file = this.#file(agent, fileId);
    agent.draft = { ...agent.draft, files: agent.draft.files.filter((other) => other.id !== fileId) };
    this.#saves.saveAgents(this.#saved);
    const used = this.#items(agent).some((item) => item.files?.some((other) => other.id === fileId));
    if (!used) await this.#attached.drop(id, file);
  }

  /** Only what the user has added or sent in this chat, so the page cannot hand over anything else. */
  #file(agent, id) {
    const file = agent.added.get(id) ?? [agent.draft, ...this.#items(agent)].flatMap((from) => from.files ?? []).find((other) => other.id === id);
    if (!file) throw new Error('A file is not there any more. Remove it and add it again.');
    return file;
  }

  /** Everything that is kept for a chat: its pictures and copies of files. */
  async #forgetFiles(id) {
    for (const kept of [this.#pictures, this.#attached, this.#copies]) {
      const folder = await kept?.release(id);
      if (folder) await this.#disk.trash(folder);
    }
  }

  /** What was kept for chats that are gone goes too. Of the pictures in an imported chat that is off the map Claude Code has its own copy. */
  async #tidyFiles() {
    if (!this.#agents.size) return;
    const owners = new Set([this.#pictures, this.#attached, this.#copies].flatMap((kept) => kept?.owners() ?? []));
    for (const id of owners) if (!this.#agents.has(id)) await this.#forgetFiles(id);
    for (const id of this.#copies?.owners() ?? []) await this.#copies.trim(id);
    for (const id of this.#pictures?.owners() ?? []) {
      const agent = this.#agents.get(id);
      if (agent?.imported && isAway(agent)) await this.#pictures.trim(id, agent.draft.pictures.map((picture) => picture.id));
    }
  }

  respond(id, pendingId, response) {
    this.#get(id).pendings.get(pendingId)?.answer(response ?? {});
  }

  rename(id, name) {
    const agent = this.#get(id);
    const title = clip(String(name).replace(/\s+/g, ' ').trim(), 60);
    if (title) Object.assign(agent, { name: title, unnamed: false });
    if (title && agent.shared) this.#retitle(agent).catch((error) => console.error(`Could not rename a chat: ${error.message}`));
    this.#changed(agent);
  }

  /** Gives the saved chat the agent's name. The Claude app can put its own name back, so that one is ignored from now on. */
  async #retitle(agent) {
    if (agent.title === agent.name) return;
    agent.oldTitle = agent.title;
    agent.title = agent.name;
    await this.#chats.rename(agent.sessionId, agent.name, agent.cwd);
  }

  async setMode(id, mode) {
    const agent = this.#get(id);
    if (!MODES.includes(mode)) throw new Error('Unknown permission mode.');
    const result = await agent.live?.query.setPermissionMode(mode).catch((error) => {
      throw /for this model/.test(error.message) ? new Error(NO_AUTO) : error;
    });
    this.#putOn(agent, MODES.includes(result?.mode) ? result.mode : mode);
    this.#changed(agent);
  }

  /** Remembers what a chat was on before Plan, because that is what it goes on in afterwards. */
  #putOn(agent, mode) {
    if (mode === 'plan' && agent.mode !== 'plan') agent.modeBefore = agent.mode;
    agent.mode = mode;
  }

  /** The mode to suggest once its plan is approved. */
  #afterPlan(agent) {
    const mode = agent.modeBefore || 'auto';
    return mode === 'auto' && this.#listed(agent)?.auto === false ? 'default' : mode;
  }

  markSeen(id) {
    const agent = this.#get(id);
    if (agent.state === 'done') this.#set(agent, { state: 'idle', activity: '' });
  }

  /** From the next reply on. */
  async setModel(id, model) {
    const agent = this.#get(id);
    const { efforts } = this.#model(model);
    await agent.live?.query.setModel(model || undefined);
    agent.model = model;
    await this.#applyEffort(agent, nearestEffort(agent.effort, efforts));
    this.#changed(agent);
  }

  /** From the next reply on. */
  async setEffort(id, effort) {
    const agent = this.#get(id);
    this.#checkEffort(this.#levels(agent), effort);
    await this.#applyEffort(agent, effort);
    this.#changed(agent);
  }

  /** Takes an agent off the map without touching its chat. */
  hide(id) {
    const agent = this.#get(id);
    if (agent.state === 'working') throw new Error('It is still working. Wait until it is done, or stop it first.');
    this.#checkNothingRuns(agent);
    agent.hidden = true;
    this.#close(agent);
    this.#saves.saveAgents(this.#saved);
    this.emit('event', { type: 'removed', id });
    this.emit('event', { type: 'hidden' });
  }

  #checkNothingRuns(agent) {
    this.#checkFilesDone(agent);
    const { running } = agent.helpers;
    if (!running.length) return;
    const advice = running.length > 1 ? 'Stop them first, or wait until they are done.' : 'Stop it first, or wait until it is done.';
    throw new Error(`${listed(running, 'is', 'are')} still running. ${advice}`);
  }

  #checkFilesDone({ rewinding }) {
    if (rewinding) throw new Error('Its files are being changed back. Try again in a moment.');
  }

  hidden = () =>
    [...this.#agents.values()].filter((agent) => agent.hidden && !agent.archived).map(({ id, name, cwd, usedAt }) => ({ id, name, cwd, usedAt }));

  unhide(id) {
    const agent = this.#get(id);
    agent.hidden = false;
    this.#changed(agent, agent.updatedAt);
    this.emit('event', { type: 'hidden' });
  }

  /** What remove() would take with it. */
  async removal(id) {
    const agent = this.#get(id);
    const made = agent.made && (await this.#disk.isOwn(agent.cwd));
    const shared = [...this.#agents.values()].some((other) => other !== agent && isInside(other.cwd, agent.cwd));
    return { folder: agent.cwd, made, shared, claude: agent.shared || agent.leftInClaude, files: made ? await this.#disk.count(agent.cwd) : 0 };
  }

  /** Deletes the chat for good, and the folder too if the app made it and the user wants that. */
  remove(id, { folder = false } = {}) {
    const agent = this.#get(id);
    agent.leaving ??= this.#leave(agent, folder === true).finally(() => {
      agent.leaving = null;
    });
    return agent.leaving;
  }

  async #leave(agent, withFolder) {
    this.#checkFilesDone(agent);
    const { made, shared } = await this.removal(agent.id);
    const open = agent.shared || agent.leftInClaude ? await this.#chats.open() : new Map();
    if (agent.shared) this.syncOpen(open);
    const before = agent.sessions.filter((id) => id !== agent.sessionId || agent.rewound?.apart === id);
    if (agent.elsewhere || before.some((id) => ['busy', 'waiting'].includes(open.get(id)))) {
      throw new Error('Claude is still working on it in the Claude app. Stop it there first.');
    }
    if (withFolder && (!made || shared)) throw new Error('That folder has to stay. Nothing was deleted.');
    const wasLive = agent.live !== null;
    const cut = agent.helpers.running;
    const closing = this.#close(agent);
    if (agent.state === 'working') this.#stopped(agent);
    else if (cut.length) this.#note(agent, 'info', `You stopped ${listed(cut)}.`);

    await closing;

    // The folder goes first: it is the part that can fail, and then the chat is still there.
    if (withFolder) {
      await this.#disk.trash(agent.cwd).catch(() => {
        throw new Error('The folder could not be deleted. Close anything that has it open and try again. Nothing was deleted.');
      });
    }
    const forget = async () => {
      const files = await this.#disk.claudeFiles(agent.sessions, withFolder);
      for (const file of files) await this.#disk.trash(file);
      return files.length;
    };
    try {
      await forget();
      if (wasLive) {
        // Claude Code can write a last line while it closes.
        await new Promise((done) => setTimeout(done, this.#closingTime));
        await forget();
      }
      const saved = this.#saves.release(agent.id);
      if (saved) await this.#disk.trash(saved);
      await this.#forgetFiles(agent.id);
    } catch {
      throw new Error('Part of this chat could not be deleted. Try again in a moment.');
    }
    this.#agents.delete(agent.id);
    this.#saves.saveAgents(this.#saved);
    this.emit('event', { type: 'removed', id: agent.id });
  }

  folder = (id) => this.#get(id).cwd;

  /** The SDK's side of a chat that is open right now, or null. */
  running = () => [...this.#agents.values()].find((agent) => agent.live)?.live.query ?? null;

  isBusy = () => [...this.#agents.values()].some((agent) => isAtWork(agent) || agent.pendings.size > 0);

  /** Everything is saved at once. Resolves when what ran in the background has ended too. */
  shutdown() {
    const agents = [...this.#agents.values()];
    const closing = agents.map((agent) => {
      agent.cut = agent.helpers.running; // said when the app opens again
      const end = () => this.#close(agent);
      return agent.rewinding ? agent.rewinding.then(end, end) : end(); // files are never left half changed
    });
    this.#saves.flush();
    return Promise.all(closing).then(() => this.#saves.flush());
  }

  // ---- Chats from other Claude windows ----

  /** `chats` is everything Claude Code has saved, see chats.js. New ones get a place on the map and lost ones leave it. */
  syncChats(chats) {
    const owners = new Map();
    for (const agent of this.#agents.values()) for (const id of agent.sessions) owners.set(id, agent);
    const saved = new Set(chats.map((chat) => chat.id));
    for (const chat of chats) {
      const agent = owners.has(chat.id) ? null : owners.get(chat.before.find((id) => owners.has(id)));
      // Once the two have parted the chat here is a newer one, so what the Claude app does with the old one is no longer about it.
      if (!agent || (agent.leftInClaude && (agent.rewound?.apart || !chat.before.includes(agent.sessionId)))) continue;
      owners.set(chat.id, agent);
      if (agent.state !== 'working' && !agent.claiming && !agent.rewinding) this.#moveOn(agent, chat);
    }

    for (const agent of [...this.#agents.values()]) {
      if (!agent.imported || agent.live || agent.leaving || agent.claiming || agent.rewinding || agent.sessions.some((id) => saved.has(id))) continue;
      this.#agents.delete(agent.id);
      this.#saves.saveAgents(this.#saved);
      this.emit('event', agent.hidden ? { type: 'hidden' } : { type: 'removed', id: agent.id });
      this.#forgetFiles(agent.id).catch((error) => console.error(`Could not delete pictures and files: ${error.message}`));
    }
    for (const chat of chats) {
      const agent = owners.get(chat.id);
      if (!agent && chat.byPerson && !chat.archived) this.#import(chat);
      else if (agent?.sessionId === chat.id) this.#follow(agent, chat);
    }
    const watched = this.#agents.get(this.#watched);
    return watched ? this.watch(watched.id) : Promise.resolve();
  }

  /** Shows this chat in the Claude app. From then on both use the same one. */
  async openInClaude(id) {
    const agent = this.#get(id);
    if (agent.leaving) throw new Error('This chat is being deleted.');
    if (agent.state === 'working') throw new Error('It is still working here. Wait until it is done, or stop it first.');
    this.#checkNothingRuns(agent);
    if (!agent.sessionId) throw new Error('Send a message first. Then there is a chat to open.');
    if (agent.rewound) throw new Error('You went back to an earlier message. Send a message first, because until then the Claude app still has all of the old chat.');
    if (!existsSync(agent.cwd)) throw new Error(`Its folder is gone: ${agent.cwd}`);
    if (agent.live) {
      this.#close(agent);
      await new Promise((done) => setTimeout(done, this.#closingTime)); // it can write a last line while it closes
    }
    if (!agent.shared) await this.#retitle(agent);
    await this.#chats.handOver(agent.sessionId, agent.cwd);
    if (agent.shared) return;
    Object.assign(agent, { shared: true, syncedAt: Date.now() });
    this.#changed(agent, agent.updatedAt);
  }

  /** `open` says what other Claude windows are doing: chat id -> 'busy', 'waiting' or 'idle'. */
  syncOpen(open) {
    for (const agent of this.#agents.values()) {
      const doing = agent.shared ? open.get(agent.sessionId) : '';
      // An idle one can be used here: the Claude app reads a chat again when it has changed.
      const elsewhere = doing === 'busy' || doing === 'waiting' ? doing : '';
      if (elsewhere === agent.elsewhere) continue;
      agent.elsewhere = elsewhere;
      this.#changed(agent, agent.updatedAt);
      if (elsewhere || (agent.imported && !agent.loaded)) continue;
      this.#catchUp(agent)
        .catch(() => {}) // the next look at the chats tries again
        .then(() => agent.elsewhere || agent.state === 'working' || this.#endTools(agent));
    }
  }

  #import(chat) {
    const name = clip(chat.title.replace(/\s+/g, ' ').trim(), 60) || 'Claude chat';
    const agent = this.#blank({
      id: chat.id, name, unnamed: false, cwd: chat.cwd, made: false,
      mode: MODES.includes(chat.mode) ? chat.mode : 'default', model: chat.model, effort: nearestEffort(chat.effort, EFFORTS),
      appMode: chat.mode, appModel: chat.model, appEffort: chat.effort,
      trusted: null, // asked when it is first used here
      createdAt: chat.createdAt, updatedAt: chat.updatedAt, usedAt: chat.usedAt ?? 0, turns: 0, sessionId: chat.id, sessions: [...chat.before, chat.id],
      imported: true, shared: true, listed: chat.listed === true, title: chat.title, changedAt: chat.updatedAt, syncedAt: 0,
    });
    this.#agents.set(agent.id, agent);
    this.#changed(agent, chat.updatedAt);
  }

  /** Going back to an earlier message in the Claude app starts a new file. It is still the same chat. */
  #moveOn(agent, chat) {
    const cut = agent.helpers.running;
    this.#close(agent);
    Object.assign(agent, { sessionId: chat.id, sessions: [...agent.sessions, chat.id], readAt: 0, memory: null, rewound: null });
    if (agent.imported) Object.assign(agent, { items: [], loaded: false, past: null });
    this.#sayCut(agent, cut);
    this.#changed(agent, chat.updatedAt);
    this.emit('event', { type: 'history', id: agent.id });
  }

  /** Its process here did not know what was said there, so it had to go, with everything it still ran. */
  #sayCut(agent, cut) {
    if (cut.length) this.#note(agent, 'info', `This chat went on in the Claude app, so ${listed(cut, 'was', 'were')} stopped here.`);
  }

  #follow(agent, chat) {
    agent.changedAt = Math.max(agent.changedAt, chat.updatedAt);
    // Older copies belong to it, so they go too when it is deleted.
    agent.sessions = [...new Set([...chat.before, ...agent.sessions])];
    if (chat.usedAt > agent.usedAt) {
      agent.usedAt = chat.usedAt;
      // At work it changes all the time, and only counts once that is over.
      if (agent.state !== 'working' && !agent.elsewhere) this.#changed(agent, agent.updatedAt);
    }
    if (!agent.shared) {
      agent.title = chat.title; // only a guess, so the name given here stays
      return;
    }
    if (agent.imported && agent.createdAt !== chat.createdAt) {
      agent.createdAt = chat.createdAt;
      this.#changed(agent, agent.updatedAt);
    }
    const archived = chat.archived || (agent.listed && chat.listed === false);
    if (chat.listed) agent.listed = true;
    if (archived !== agent.archived && !isAtWork(agent)) {
      agent.archived = archived;
      if (agent.hidden) this.emit('event', { type: 'hidden' });
      else if (archived) this.emit('event', { type: 'removed', id: agent.id });
      this.#changed(agent, chat.updatedAt);
    }
    if (!isAtWork(agent)) this.#followSettings(agent, chat); // otherwise the next look does it
    if (!chat.title || chat.title === agent.title || chat.title === agent.oldTitle) return;
    Object.assign(agent, { title: chat.title, oldTitle: '', name: clip(chat.title.replace(/\s+/g, ' ').trim(), 60), unnamed: false });
    this.#changed(agent, chat.updatedAt);
  }

  /** Whichever app a setting was changed in last counts, but a chat made here keeps its own when the Claude app first opens it. */
  #followSettings(agent, chat) {
    let changed = false;
    for (const [setting, { seen, known }] of Object.entries(FOLLOWED)) {
      if (!known(chat[setting]) || chat[setting] === agent[seen]) continue;
      if (agent.imported || agent[seen]) {
        if (setting === 'mode') this.#putOn(agent, chat.mode);
        else agent[setting] = chat[setting];
      }
      agent[seen] = chat[setting];
      changed = true;
    }
    if (!changed) return;
    agent.effort = nearestEffort(agent.effort, this.#levels(agent));
    this.#close(agent); // the next message opens it again with these
    this.#changed(agent, agent.updatedAt);
  }

  /** Adds what was said in this chat elsewhere since it was last read here. */
  #catchUp(agent) {
    agent.reading ??= this.#read(agent).finally(() => {
      agent.reading = null;
    });
    return agent.reading;
  }

  async #read(agent) {
    // While it works here, everything comes in by itself.
    if (!agent.shared || !this.#chats || agent.state === 'working') return;
    const whole = agent.imported && !agent.loaded;
    if (!whole && agent.changedAt <= agent.readAt) return;
    const from = agent.changedAt;
    let rows = await this.#chats.read(agent.sessionId, agent.cwd);
    const summary = summaryOf(rows);
    if (!whole) rows = await this.#withGap(agent, rows);
    if (agent.state === 'working') return;
    agent.readAt = from;
    const left = leftOf(rows, agent.rewound);
    if (agent.rewound && (left.went || left.landed)) this.#landed(agent);
    const news = whole ? left.rows : left.went ? left.rest : rowsAfter(left.rows, agent.syncedAt, agent.summary);
    agent.summary = summary;
    if (!news.length && !whole) return;
    const options = { cwd: agent.cwd, whole, running: agent.elsewhere !== '', keep: this.#keep(agent) };
    if (whole) {
      agent.items = [...itemsFromRows(news, options), ...this.#items(agent)];
      Object.assign(agent, { loaded: true, past: pastOf(agent.sessionId, summary) });
    } else {
      const shown = this.#items(agent);
      const items = itemsFromRows(news, { ...options, known: (id) => shown.findLast((other) => other.id === id) });
      for (const item of items) this.#put(agent, item);
      const cut = agent.helpers.running;
      // The process that is open here has not heard any of this, so the next message starts a new one.
      // Rows without anything to show can be its own, about what it runs in the background.
      if (items.length || !cut.length) {
        this.#close(agent);
        this.#sayCut(agent, cut);
      }
    }
    agent.syncedAt = Math.max(agent.syncedAt, lastTime(news));
    if (left.went) this.#note(agent, 'info', 'You went back to an earlier message here, but then this chat went on in the Claude app from where it was. So Claude knows all of it again.');
    this.#saves.saveAgents(this.#saved);
  }

  /** Claude can shorten a chat after it was last read here. Then the first part of what is new is above the summary. */
  async #withGap(agent, rows) {
    const since = () => rows.find((row) => !row.isCompactSummary);
    while (summaryOf(rows) && !(since() && timeOf(since()) <= agent.syncedAt)) {
      const before = await this.#chats.before(agent.sessionId, summaryOf(rows)).catch(() => []);
      if (!before.length) break; // then at least the rest of it
      const known = new Set(before.map((row) => row.uuid));
      rows = [...before, ...rows.filter((row) => !known.has(row.uuid))];
    }
    return rows;
  }

  // ---- Models ----

  #model(value) {
    const model = this.#models.find((entry) => entry.value === value);
    if (!model) throw new Error('That model is not available on your account.');
    return model;
  }

  /** Its model on the list. The Claude app uses full names, so "claude-opus-5-6" can be "opus" here. The default comes first, so it is the last resort. */
  #listed = ({ model }) => this.#models.find((entry) => entry.value === model) ?? this.#models.findLast((entry) => entry.id === model);

  #modelOf = (agent) => this.#listed(agent)?.value ?? agent.model;

  /** The effort levels of its model. A chat can still hold a model that is no longer listed; then Claude decides what it accepts. */
  #levels = (agent) => this.#listed(agent)?.efforts ?? EFFORTS;

  #checkEffort(levels, effort) {
    if (!levels.includes(effort)) throw new Error('That model does not have this effort level.');
  }

  async #applyEffort(agent, effort) {
    await agent.live?.query.applyFlagSettings({ effortLevel: this.#levels(agent).length ? effort : null });
    agent.effort = effort;
  }

  // ---- State ----

  #get(id) {
    const agent = this.#agents.get(id);
    if (!agent) throw new Error('That agent is no longer on the map.');
    return agent;
  }

  #blank(saved) {
    const agent = {
      imported: false, // it came from another Claude window
      shared: false, // other Claude windows can have it open
      elsewhere: '', // what one of them is doing with it: '' | busy | waiting
      archived: false,
      hidden: false, // the user took it off the map
      listed: false, // the Claude app has shown it, so when it no longer does, it was deleted there
      leftInClaude: false, // the Claude app still has the part from before /clear
      title: '', // the saved chat's own name, and the one it had before it was renamed here
      oldTitle: '',
      modeBefore: '', // what it was on before Plan, or '' when it began there
      appMode: '', // what the Claude app last had it on
      appModel: '',
      appEffort: '',
      state: 'idle', // idle | working | done | error. "needs" comes from pendings
      activity: '',
      busySince: 0, // when this turn began, and what it is doing now
      activitySince: 0,
      memory: null, // how much of the chat Claude has in mind, see Memory in docs/CONTRACT.md. Not known before its first reply here
      items: null, // read from disk when first needed
      pendings: new Map(),
      helpers: null,
      cut: null, // what still ran in the background when the app closed
      closing: null, // resolves when the last process has let go of the chat
      live: null, // the running query
      idleTimer: null,
      leaving: null, // set while it is being deleted
      claiming: null, // set while it is made ready to go on here
      rewinding: null, // set while it goes back to an earlier message, or its files are put back
      rewound: null, // it went back, but Claude's file does not show that yet: { row, before, at }, see leftOf in rewind.js. With `apart`, see #goApart
      reading: null, // set while its chat is being read
      loaded: false, // an imported chat has been read, as far back as Claude still knows it word for word
      past: null, // what comes before that, see pastOf
      fetching: null, // set while older messages are being read
      summary: null, // the last summary that was seen in its chat. null: not known
      readAt: 0, // what changedAt was when the chat was last read
      changedAt: 0, // when the saved chat last changed
      usedAt: 0, // when you or Claude last said something in it, here or elsewhere. 0: nobody has, or not known yet
      draft: { text: '', pictures: [], files: [] },
      added: new Map(), // id -> a picture or file the page has added since the app was opened
      given: [], // where the files are that were handed over in this chat, so reading them is no question
      ...saved,
    };
    agent.helpers = new Helpers({
      cwd: () => agent.cwd,
      onChange: () => this.#changed(agent),
      onItem: (helperId, item) => this.emit('event', { type: 'helper', id: agent.id, helperId, item }),
      onEnd: (ended) => this.#helperEnded(agent, ended),
    });
    return agent;
  }

  #restore(saved) {
    // Saved by a version that did not keep this. For an imported chat the first look at Claude's own files says it.
    const forgotten = saved.usedAt === undefined && !saved.imported;
    const agent = this.#blank({
      id: saved.id,
      name: saved.name,
      unnamed: saved.unnamed === true,
      cwd: saved.cwd,
      mode: MODES.includes(saved.mode) ? saved.mode : 'default',
      modeBefore: MODES.includes(saved.modeBefore) ? saved.modeBefore : '',
      made: saved.made === true,
      model: saved.model ?? '',
      effort: nearestEffort(saved.effort, EFFORTS),
      appMode: saved.appMode ?? '',
      appModel: saved.appModel ?? '',
      appEffort: saved.appEffort ?? '',
      trusted: saved.trusted ?? (saved.imported ? null : false),
      createdAt: saved.createdAt,
      updatedAt: saved.updatedAt,
      usedAt: forgotten ? lastSaid(this.#saves.loadItems(saved.id)) : (saved.usedAt ?? 0),
      turns: saved.turns ?? 0,
      sessionId: saved.sessionId ?? '',
      sessions: saved.sessions ?? [saved.sessionId].filter(Boolean),
      past: saved.past ? pastOf(saved.past.chat, saved.past.summary) : null,
      imported: saved.imported === true,
      shared: saved.shared === true,
      archived: saved.archived === true,
      hidden: saved.hidden === true,
      listed: saved.listed === true,
      leftInClaude: saved.leftInClaude === true,
      title: saved.title ?? '',
      oldTitle: saved.oldTitle ?? '',
      // Everything up to then is already in the transcript. An imported one has none until it is read.
      syncedAt: saved.imported ? 0 : (saved.syncedAt ?? saved.updatedAt ?? 0),
      draft: { text: saved.draft?.text ?? '', pictures: saved.draft?.pictures ?? [], files: saved.draft?.files ?? [] },
      given: saved.given ?? [],
      memory: saved.memory ?? null,
      rewound: saved.rewound ?? null,
    });
    this.#agents.set(agent.id, agent);
    if (saved.state === 'done') Object.assign(agent, { state: 'done', activity: 'Finished' });
    if (saved.state === 'error') Object.assign(agent, { state: 'error', activity: 'Stopped with an error' });
    const cut = saved.running ?? [];
    if (saved.state === 'working') this.#note(agent, 'info', 'The app closed while this was running. Send a message to carry on.');
    else if (cut.length) this.#note(agent, 'info', `The app closed while ${listed(cut, 'was', 'were')} still running. Send a message to carry on.`);
    if (saved.state === 'working' || cut.length || forgotten) this.#saves.saveAgents(this.#saved); // so this is only said, or looked up, once
  }

  #saved = () =>
    [...this.#agents.values()].map((agent) => ({
      id: agent.id,
      name: agent.name,
      unnamed: agent.unnamed,
      cwd: agent.cwd,
      made: agent.made,
      mode: agent.mode,
      modeBefore: agent.modeBefore,
      model: agent.model,
      effort: agent.effort,
      appMode: agent.appMode,
      appModel: agent.appModel,
      appEffort: agent.appEffort,
      trusted: agent.trusted,
      createdAt: agent.createdAt,
      updatedAt: agent.updatedAt,
      usedAt: agent.usedAt,
      turns: agent.turns,
      sessionId: agent.sessionId,
      sessions: agent.sessions,
      // An imported chat is read again. For one that became ours this is the way back to what was said before.
      ...(!agent.imported && agent.past?.start && { past: { chat: agent.past.chat, summary: agent.past.start } }),
      imported: agent.imported,
      shared: agent.shared,
      archived: agent.archived,
      hidden: agent.hidden,
      listed: agent.listed,
      leftInClaude: agent.leftInClaude,
      title: agent.title,
      oldTitle: agent.oldTitle,
      syncedAt: agent.syncedAt,
      state: agent.state,
      ...((agent.draft.text || agent.draft.pictures.length || agent.draft.files.length) && { draft: agent.draft }),
      ...(agent.given.length && { given: agent.given }),
      ...(agent.rewound && { rewound: agent.rewound }),
      running: agent.cut ?? agent.helpers.running,
      ...(agent.memory && { memory: agent.memory }),
    }));

  #view(agent) {
    const pending = agent.pendings.values().next().value?.view ?? null;
    const elsewhere = agent.state === 'working' ? '' : agent.elsewhere;
    const { views: helpers, running } = agent.helpers;
    const more = running.length > 1 ? ` and ${running.length - 1} more` : '';
    const quiet = running.length && agent.state !== 'working' ? `Still running: ${running[0]}${more}` : agent.activity;
    const [status, activity] = pending ? ['needs', pending.activity] : (ELSEWHERE[elsewhere] ?? [agent.state, quiet]);
    return {
      id: agent.id,
      name: agent.name,
      cwd: agent.cwd,
      status,
      activity,
      elsewhere,
      busySince: status === 'working' ? agent.busySince : 0,
      activitySince: status === 'working' && agent.busySince ? agent.activitySince : 0,
      memory: agent.memory,
      canOpen: agent.sessionId !== '',
      mode: agent.mode,
      model: this.#modelOf(agent),
      effort: agent.effort,
      createdAt: agent.createdAt,
      updatedAt: agent.updatedAt,
      usedAt: agent.usedAt,
      helpers,
      pending: pending && pending.request,
      pendingCount: agent.pendings.size,
      turns: agent.turns,
    };
  }

  #changed(agent, at = Date.now()) {
    if (this.#agents.get(agent.id) !== agent) return;
    agent.updatedAt = at;
    this.#saves.saveAgents(this.#saved);
    if (!isAway(agent)) this.emit('event', { type: 'agent', agent: this.#view(agent) });
  }

  #set(agent, changes) {
    if (Object.entries(changes).every(([key, value]) => agent[key] === value)) return;
    const { state = agent.state, activity = agent.activity } = changes;
    if (state !== agent.state) agent.busySince = state === 'working' ? Date.now() : 0;
    if (state !== agent.state || activity !== agent.activity) agent.activitySince = Date.now();
    Object.assign(agent, changes);
    this.#changed(agent);
  }

  #items(agent) {
    if (agent.imported) return (agent.items ??= []); // Claude keeps these, see #read
    agent.items ??= this.#saves.loadItems(agent.id).map((item) => {
      // Nothing can still be running in a transcript that was read from disk.
      if (item.kind === 'tool' && item.status === 'running') return { ...item, status: 'error' };
      if (item.kind === 'assistant' && item.streaming) return { ...item, streaming: false };
      if (item.copies && !this.#copies?.has(agent.id, item.copies)) return { ...item, copies: undefined };
      return item;
    });
    return agent.items;
  }

  #put(agent, item) {
    if (this.#agents.get(agent.id) !== agent) return;
    const items = this.#items(agent);
    const at = items.findLastIndex((other) => other.id === item.id);
    if (at < 0) items.push(item);
    else items[at] = item;
    this.#keepItems(agent);
    this.emit('event', { type: 'item', id: agent.id, item });
  }

  #keepItems(agent) {
    // What was read back from Claude's own file stays there.
    if (!agent.imported) this.#saves.saveItems(agent.id, () => this.#items(agent).slice(agent.past?.shown ?? 0));
  }

  #note(agent, tone, text) {
    this.#put(agent, { id: randomUUID(), kind: 'notice', tone, text, at: Date.now() });
  }

  // ---- Running ----

  #start(agent) {
    const input = createInput();
    const live = { input, query: null, closed: false, stopping: false, forceTimer: null, text: null, errors: '', warned: false, chosen: '' };
    live.query = this.#query({
      prompt: input,
      options: {
        ...this.#options,
        cwd: agent.cwd,
        permissionMode: agent.mode,
        systemPrompt: { type: 'preset', preset: 'claude_code' },
        tools: { type: 'preset', preset: 'claude_code' },
        settingSources: sourcesOf(agent.trusted),
        includePartialMessages: true,
        forwardSubagentText: true, // what helpers say, next to what they do
        enableFileCheckpointing: true, // Claude copies files before it changes them, so that can be undone
        perTaskStopAffordance: true, // Stop ends the turn. What runs in the background is stopped one by one
        canUseTool: (tool, toolInput, context) => this.#ask(agent, live, tool, toolInput, context),
        stderr: (text) => {
          live.errors = (live.errors + text).slice(-2_000);
        },
        // Said out loud even for the default, so a resumed chat does not fall back to a model it used earlier.
        model: agent.model || 'default',
        ...(this.#levels(agent).length > 0 && { effort: agent.effort }),
        ...(agent.sessionId && { resume: agent.sessionId, ...(agent.rewound && { resumeSessionAt: agent.rewound.before, forkSession: agent.rewound.apart === agent.sessionId }) }),
      },
    });
    live.over = this.#listen(agent, live);
    return live;
  }

  async #listen(agent, live) {
    let problem = '';
    try {
      for await (const message of live.query) {
        if (!live.closed) this.#receive(agent, live, message); // leaving the loop would end it before its work is stopped
      }
    } catch (error) {
      problem = error?.message ?? String(error);
    }
    if (live.closed) return;
    const cut = agent.helpers.running;
    this.#close(agent);
    if (live.stopping) return this.#stopped(agent);
    if (agent.state !== 'working') {
      if (cut.length) this.#fail(agent, `Claude stopped unexpectedly, so it will not hear from ${listed(cut)}. Send a message to carry on.`);
      return;
    }
    if (/no conversation found/i.test(`${problem} ${live.errors}`)) {
      agent.sessionId = '';
      this.#fail(agent, "This chat's memory could not be loaded. Send your message again to start fresh in the same folder.");
    } else {
      this.#fail(agent, problem || live.errors.trim() || 'Claude stopped unexpectedly.');
    }
  }

  /** Resolves when it has let go of everything. */
  #close(agent) {
    const { live } = agent;
    clearTimeout(agent.idleTimer);
    if (!live) return agent.closing;
    agent.live = null;
    live.closed = true;
    clearTimeout(live.forceTimer);
    this.#settleText(agent, live);
    this.#dismiss(agent, 'The chat was closed.');
    const left = agent.helpers.runningIds;
    agent.helpers.clear();
    const end = () => {
      live.input.end();
      try {
        live.query.close();
      } catch {
        // Already gone.
      }
    };
    if (!left.length) return end();
    // On Windows a command goes on without the Claude that started it, so it has to be stopped by name first.
    // Claude says yes before it has done that, and only does it when this app lives until Claude itself is gone.
    const stopped = Promise.allSettled(left.map(async (id) => live.query.stopTask(id)));
    agent.closing = within(stopped, END_PATIENCE)
      .then(end)
      .then(() => within(live.over, END_PATIENCE))
      .then(() => {
        agent.closing = null;
      });
    return agent.closing;
  }

  #fail(agent, text) {
    this.#note(agent, 'error', text);
    this.#endTools(agent);
    this.#set(agent, { state: 'error', activity: 'Stopped with an error' });
  }

  #stopped(agent) {
    this.#endTools(agent);
    this.#note(agent, 'info', 'You stopped this turn.');
    this.#set(agent, { state: 'idle', activity: '' });
  }

  /** Steps that were cut off never report back. */
  #endTools(agent) {
    for (const item of this.#items(agent)) {
      if (item.kind === 'tool' && item.status === 'running') this.#put(agent, { ...item, status: 'error', ...settled(item, true) });
    }
  }

  // ---- Approvals and questions ----

  #ask(agent, live, tool, input, context) {
    const by = context.agentID ?? '';
    if (live.closed || (live.stopping && !agent.helpers.isBehind(by))) {
      return Promise.resolve({ behavior: 'deny', message: 'The user stopped this turn.', interrupt: true });
    }
    if (onlyReads(tool, input, agent.given)) return Promise.resolve({ behavior: 'allow', updatedInput: input });
    return new Promise((done) => {
      const id = context.requestId ?? randomUUID();
      const settle = (result) => {
        if (!agent.pendings.delete(id)) return;
        done(result);
        this.#changed(agent);
      };
      const deny = (message, interrupt = false) => settle({ behavior: 'deny', message, interrupt });
      // A helper can make a plan too, but that one is not about the mode of the whole chat.
      const isPlan = tool === 'ExitPlanMode' && !by;
      let view;
      if (tool === 'AskUserQuestion') view = questionView(id, input);
      else if (isPlan) view = planView(id, input, this.#afterPlan(agent));
      else view = permissionView(id, tool, input, context, agent.cwd, agent.helpers.name(by));

      agent.pendings.set(id, {
        view,
        by,
        dismiss: (message) => deny(message, true),
        answer: (response) => {
          if (tool === 'AskUserQuestion') {
            if (!response.answers) return deny('The user skipped the question.');
            this.#note(agent, 'info', `You answered: ${Object.values(response.answers).join('; ')}`);
            return settle({ behavior: 'allow', updatedInput: { ...input, answers: response.answers } });
          }
          if (isPlan) return this.#answerPlan(agent, live, input, response, settle);
          if (response.allow !== true) {
            const message = String(response.message ?? '').trim();
            this.#note(agent, 'info', message ? `You said no: ${message}` : 'You said no.');
            return deny(message ? `The user said no: ${message}` : 'The user said no to this.');
          }
          const always = response.always === true && !context.suppressAlwaysAllowRule;
          settle({
            behavior: 'allow',
            updatedInput: input,
            // "For this chat" must stay in this chat, whatever Claude Code suggests.
            ...(always && { updatedPermissions: (context.suggestions ?? []).map((rule) => ({ ...rule, destination: 'session' })) }),
          });
        },
      });
      context.signal?.addEventListener('abort', () => deny('This request was cancelled.'), { once: true });
      this.#changed(agent);
    });
  }

  #answerPlan(agent, live, input, response, settle) {
    // The card goes away now, and the plan is worth reading again.
    if (input.plan) this.#put(agent, { id: randomUUID(), kind: 'assistant', text: String(input.plan), streaming: false, at: Date.now() });
    if (response.allow !== true) {
      const message = String(response.message ?? '').trim();
      this.#note(agent, 'info', message ? `You asked for changes: ${message}` : 'You said no to this plan.');
      const words = message
        ? `The user wants this changed in the plan before you start: ${message}`
        : 'The user does not want to start on this plan. Ask what should be different.';
      return settle({ behavior: 'deny', message: words, interrupt: false });
    }
    // Without a mode of its own Claude Code goes on in Manual and asks about every file.
    const mode = response.mode !== 'plan' && MODES.includes(response.mode) ? response.mode : this.#afterPlan(agent);
    live.chosen = mode;
    this.#putOn(agent, mode);
    this.#note(agent, 'info', `You started the plan. Permissions are now on ${MODE_WORDS.find((entry) => entry.value === mode).label}.`);
    settle({ behavior: 'allow', updatedInput: input, updatedPermissions: [{ type: 'setMode', mode, destination: 'session' }] });
  }

  #dismiss(agent, message, which = () => true) {
    for (const pending of [...agent.pendings.values()]) if (which(pending.by)) pending.dismiss(message);
  }

  // ---- Messages from Claude ----

  #receive(agent, live, message) {
    agent.syncedAt = Date.now(); // whatever Claude saves of this has already been shown
    if (message.session_id && !message.parent_tool_use_id && message.session_id !== agent.sessionId) {
      agent.sessionId = message.session_id;
      if (!agent.sessions.includes(message.session_id)) agent.sessions.push(message.session_id);
      this.#saves.saveAgents(this.#saved);
    }
    switch (message.type) {
      case 'system':
        return this.#receiveSystem(agent, live, message);
      case 'stream_event':
        if (!message.parent_tool_use_id) this.#receivePartial(agent, live, message.event);
        return;
      case 'assistant':
        if (message.parent_tool_use_id) agent.helpers.hear(message);
        else this.#receiveAssistant(agent, live, message);
        return;
      case 'user':
        if (message.parent_tool_use_id) agent.helpers.hear(message);
        else this.#receiveResults(agent, message);
        return;
      case 'conversation_reset':
        return this.#startOver(agent);
      case 'rate_limit_event':
        return this.#receiveLimit(agent, live, message.rate_limit_info);
      case 'result':
        return this.#receiveResult(agent, live, message);
    }
  }

  #receiveSystem(agent, live, message) {
    const { permissionMode: mode } = message;
    if (MODES.includes(mode)) {
      // Claude Code never complains about a mode it does not take. It just goes on in another one.
      const refused = (message.subtype === 'init' || live.chosen === 'auto') && agent.mode === 'auto' && mode !== 'auto';
      live.chosen = '';
      if (mode !== agent.mode) {
        this.#putOn(agent, mode);
        this.#changed(agent);
      }
      if (refused) this.#note(agent, 'info', `${NO_AUTO} It asks you first.`);
    }
    if (message.subtype === 'status' && message.status === 'compacting') this.#set(agent, { activity: 'Tidying its memory' });
    if (message.subtype === 'api_retry' && agent.state === 'working' && !live.stopping) {
      const why = whyWaiting(message);
      if (why) this.#set(agent, { activity: why });
    }
    if (message.subtype === 'commands_changed') this.#commands.learn(agent.cwd, agent.trusted === true, message.commands);
    if (message.subtype === 'local_command_output') this.#answer(agent, message.content);
    if (message.subtype === 'compact_boundary') {
      this.#put(agent, shortened(message.uuid ?? randomUUID(), Date.now()));
      agent.summary = null; // its id is only in the file
    }
    // The "info" ones are for whoever looks into every detail. Other messages only speak of keys in a terminal.
    if (message.subtype === 'informational' && message.level !== 'info' && message.content) {
      this.#note(agent, message.level === 'warning' ? 'error' : 'info', message.content);
    }
    // A turn nobody asked for: something in the background ended, and Claude goes on by itself.
    if (message.subtype === 'init' && agent.state !== 'working') this.#busy(agent, live, 'Thinking');
    agent.helpers.receive(message);
  }

  /** Something that ran in the background ended. Its step in the conversation only said that it had started. */
  async #helperEnded(agent, { id, name, kind, toolUseId, how, summary }) {
    if (agent.live && agent.state !== 'working') this.#rest(agent, agent.live); // Claude answers this in a moment
    const words = { completed: `"${name}" is done.`, failed: `"${name}" failed.`, stopped: `"${name}" was stopped.`, 'by you': `You stopped "${name}".` };
    // In the middle of a turn that line would only be in the way.
    if (how === 'by you' || agent.state !== 'working') this.#note(agent, 'info', words[how]);
    let output = how === 'completed' || how === 'failed' ? summary : 'It was stopped.';
    if (kind === 'command') {
      const item = await this.#commandItem(agent, agent.helpers.get(id));
      this.emit('event', { type: 'helper', id: agent.id, helperId: id, item });
      output = item.output || output;
    }
    const step = this.#items(agent).findLast((item) => item.id === toolUseId);
    if (step) this.#put(agent, { ...step, status: how === 'completed' ? 'ok' : 'error', output: resultText(output, OUTPUT_LIMIT) });
  }

  /** A background command as one step. */
  async #commandItem(agent, { view, toolUseId }) {
    const step = this.#items(agent).findLast((item) => item.id === toolUseId) ?? agent.helpers.step(toolUseId);
    return {
      id: view.id, kind: 'tool', tool: 'Bash', title: view.name, detail: step?.detail ?? '',
      status: { working: 'running', done: 'ok', error: 'error' }[view.status], output: await this.#outputOf(agent, view.id), at: view.startedAt,
    };
  }

  /** The end of what a command has printed so far, or ''. */
  async #outputOf(agent, taskId) {
    // Missing from the SDK's types, though they describe the request behind it. Without it there is just nothing to show.
    const found = await agent.live?.query.getTaskOutput?.(taskId).catch(() => null);
    if (!found?.output) return '';
    return `${found.truncated ? '… only the end is shown\n' : ''}${plainText(found.output)}`;
  }

  /** What a command answered without asking a model. */
  #answer(agent, text, outcome) {
    if (text?.trim()) this.#put(agent, { id: randomUUID(), ...answerOf(text, outcome), at: Date.now() });
  }

  /**
   * After /clear Claude goes on in a new chat, which no other Claude window has. So from here on this one is only ours,
   * until it is opened in the Claude app again. Its old part still belongs to it.
   */
  #startOver(agent) {
    agent.memory = null;
    agent.rewound = null;
    this.#note(agent, 'info', `Claude starts over from here. It no longer knows what was said above.${this.#leaveBehind(agent)}`);
    this.#saves.saveAgents(this.#saved);
  }

  /** Parts from the chat the Claude app has. Returns what to say about that. */
  #leaveBehind(agent) {
    if (!agent.shared) return '';
    Object.assign(agent, { shared: false, imported: false, listed: false, title: '', oldTitle: '', leftInClaude: true });
    return ' The Claude app keeps the old chat, and what you write there no longer shows up here.';
  }

  #busy(agent, live, activity) {
    // Claude can also start a turn by itself, for example when a background task ends.
    if (live.stopping) return;
    clearTimeout(agent.idleTimer);
    this.#set(agent, { state: 'working', activity });
  }

  #receivePartial(agent, live, event) {
    if (event.type === 'message_start') {
      live.messageId = event.message.id;
      this.#readOn(agent, event.message.usage);
      if (agent.rewound) this.#landed(agent); // your message is in the file by now
      this.#busy(agent, live, 'Thinking');
    } else if (event.type === 'content_block_start' && event.content_block.type === 'text') {
      this.#settleText(agent, live);
      live.text = { messageId: live.messageId, item: { id: randomUUID(), kind: 'assistant', text: '', streaming: true, at: Date.now() } };
      this.#busy(agent, live, 'Writing a reply');
    } else if (event.type === 'content_block_delta' && event.delta.type === 'text_delta' && live.text) {
      const { item } = live.text;
      if (!item.text) this.#put(agent, item);
      item.text += event.delta.text;
      agent.usedAt = Date.now();
      this.#keepItems(agent);
      this.emit('event', { type: 'delta', id: agent.id, itemId: item.id, text: event.delta.text });
    } else if (event.type === 'content_block_stop') {
      this.#settleText(agent, live);
    }
  }

  /** Everything Claude reads for a reply is what it has in mind. The room for it is only known after a reply, see #measure. */
  #readOn(agent, usage) {
    const used = (usage?.input_tokens ?? 0) + (usage?.cache_read_input_tokens ?? 0) + (usage?.cache_creation_input_tokens ?? 0);
    if (used && agent.memory) agent.memory = { ...agent.memory, used };
  }

  async #measure(agent, live) {
    const found = await live.query.getContextUsage?.({ detail: 'summary' }).catch(() => null);
    if (!(found?.totalTokens > 0 && found.maxTokens > 0) || agent.live !== live) return;
    const shortens = found.isAutoCompactEnabled === true && found.autoCompactThreshold > 0;
    agent.memory = { used: found.totalTokens, room: shortens ? found.autoCompactThreshold : found.maxTokens, shortens };
    this.#changed(agent, agent.updatedAt);
  }

  #settleText(agent, live) {
    const open = live.text;
    live.text = null;
    if (open?.item.text) this.#put(agent, { ...open.item, streaming: false });
  }

  #receiveAssistant(agent, live, { message, error, local_command_source: isLocal, local_command_outcome: outcome }) {
    if (SIGNED_OUT.includes(error)) {
      live.text = null;
      this.#note(agent, 'error', 'Claude is not signed in. Sign in, then send your message again.');
      this.emit('signed-out');
      return;
    }
    if (isLocal) return this.#answer(agent, message.content.map((block) => block.text ?? '').join('\n'), outcome?.kind);
    if (!isMadeUp(message)) agent.usedAt = Date.now();
    for (const block of message.content) {
      if (block.type === 'text' && block.text) {
        // The finished block replaces the one that was streaming, so a dropped piece never sticks.
        const open = live.text?.messageId === message.id ? live.text.item : null;
        live.text = null;
        this.#put(agent, {
          id: open?.id ?? randomUUID(), kind: 'assistant', text: block.text, streaming: false, at: open?.at ?? Date.now(),
        });
      } else if (block.type === 'tool_use') {
        const { doing, detail } = describeTool(block.name, block.input, agent.cwd);
        this.#put(agent, {
          id: block.id, kind: 'tool', tool: block.name, title: doing, detail, status: 'running', output: '', at: Date.now(), ...asked(block.name, block.input),
        });
        this.#busy(agent, live, doing);
      }
    }
  }

  #receiveResults(agent, { message, tool_use_result: result }) {
    if (!Array.isArray(message.content)) return;
    for (const block of message.content) {
      if (block.type !== 'tool_result') continue;
      const item = this.#items(agent).findLast((other) => other.id === block.tool_use_id);
      if (!item) continue;
      const { rest, shown } = splitPictures(block.content, (image) => this.#keep(agent)(image, pictureName(item)));
      this.#put(agent, { ...item, status: block.is_error ? 'error' : 'ok', output: resultText(rest, OUTPUT_LIMIT), ...shown, ...settled(item, block.is_error, changeMade(result)) });
    }
  }

  #receiveLimit(agent, live, info) {
    this.emit('limit', info);
    if (info?.status !== 'rejected' || live.warned) return;
    live.warned = true;
    const at = info.resetsAt && new Date(info.resetsAt < 1e12 ? info.resetsAt * 1000 : info.resetsAt);
    const when = at ? ` It resets ${at.toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}.` : '';
    this.#note(agent, 'error', `You have reached your Claude plan's limit.${when}`);
  }

  #receiveResult(agent, live, message) {
    this.#settleText(agent, live);
    agent.helpers.turnOver();
    live.warned = false;
    agent.turns += 1;
    if (live.stopping) {
      live.stopping = false;
      clearTimeout(live.forceTimer);
      this.#stopped(agent);
    } else if (message.is_error || message.subtype !== 'success') {
      const text = message.errors?.filter(Boolean).join('\n');
      if (agent.rewound && isRefused(text)) {
        // Then the two have not parted after all.
        if (agent.rewound.apart) Object.assign(agent, { sessionId: agent.rewound.apart, shared: true, leftInClaude: false });
        this.#landed(agent);
        this.#note(agent, 'error', 'Claude could not go back to that message, so it still knows all that was said. Send your message again to go on from there.');
      } else if (text) this.#note(agent, 'error', text);
      this.#endTools(agent);
      this.#set(agent, { state: 'error', activity: 'Stopped with an error' });
    } else if (message.queued_turn_count > 0) {
      this.#set(agent, { activity: 'Reading your next message' });
    } else {
      this.#set(agent, { state: 'done', activity: 'Finished' });
    }
    this.#measure(agent, live);
    this.#rest(agent, live);
  }

  /** Each open conversation holds a few hundred MB, so quiet ones are closed. The chat resumes on the next message. */
  #rest(agent, live) {
    clearTimeout(agent.idleTimer);
    agent.idleTimer = setTimeout(() => {
      if (agent.live !== live || agent.state === 'working' || agent.pendings.size) return;
      // Claude would never hear how it ended.
      if (agent.helpers.running.length) return this.#rest(agent, live);
      this.#close(agent);
    }, this.#idleClose);
    agent.idleTimer.unref?.();
  }
}

/** Not on the map. */
const isAway = (agent) => agent.archived || agent.hidden;

/** Waits for a promise, but not longer than this. */
const within = (promise, ms) => Promise.race([promise, new Promise((done) => setTimeout(done, ms).unref?.())]);

/** A turn is running, or something in the background still is. */
const isAtWork = (agent) => agent.state === 'working' || agent.helpers.running.length > 0 || agent.rewinding !== null;

/** A file's path, without the agent's folder when it is in there. */
const nearby = (file, folder) => (isInside(file, folder) ? path.win32.relative(folder, file) : file);

/** helper: the name of the one that asks, or '' */
function permissionView(id, tool, input, context, cwd, helper) {
  const { ask } = describeTool(tool, input, cwd);
  const outside = context.blockedPath ? `This is outside its folder: ${context.blockedPath}` : '';
  const why = input.description || context.description || context.decisionReason || '';
  return {
    activity: `Wants to ${lowerFirst(ask)}`,
    request: {
      id,
      kind: 'permission',
      tool,
      title: ask,
      description: [helper && `Asked by the helper "${helper}".`, why, outside].filter(Boolean).join('\n'),
      detail: requestDetail(tool, input, cwd),
      canAlways: Boolean(context.suggestions?.length) && !context.suppressAlwaysAllowRule,
      careful: context.defaultToNo === true,
    },
  };
}

function planView(id, input, next) {
  const plan = String(input.plan ?? '').trim();
  return {
    activity: 'Has a plan for you',
    request: {
      id, kind: 'permission', tool: 'ExitPlanMode', title: 'The plan is ready', description: '', detail: plan, canAlways: false, careful: false,
      plan, next,
    },
  };
}

function questionView(id, input) {
  const questions = (Array.isArray(input.questions) ? input.questions : []).map((entry) => ({
    question: String(entry.question ?? ''),
    header: String(entry.header ?? ''),
    multiSelect: entry.multiSelect === true,
    options: (entry.options ?? []).map((option) => ({
      label: String(option.label ?? ''),
      description: String(option.description ?? ''),
    })),
  }));
  return { activity: 'Has a question for you', request: { id, kind: 'question', questions } };
}
