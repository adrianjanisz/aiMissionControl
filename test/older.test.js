// What was said before Claude Code shortened a chat.
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { getSessionMessages } from '@anthropic-ai/claude-agent-sdk';
import { ClaudeChats } from '../src/main/chats.js';
import { Engine } from '../src/main/engine.js';
import { itemsFromRows } from '../src/main/history.js';
import { Saves } from '../src/main/saves.js';
import { createStore } from '../src/renderer/store.js';
import { fakeClaude, ok, says, tick } from './fakes.js';

const ID = '3f0c1b52-7a44-4a1e-9d0a-0c5f3a7e1b10';

/** Writes a chat the way Claude Code does: every line knows the one before it. */
function writer() {
  const lines = [];
  let count = 0;
  let last = null;
  const add = (type, more = {}, parent = last) => {
    const n = ++count;
    const uuid = `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    lines.push({
      parentUuid: parent, isSidechain: false, type, uuid, sessionId: ID, cwd: 'C:\\app', version: '2.1.0',
      timestamp: new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString(), ...more,
    });
    if (!more.isSidechain) last = uuid;
    return uuid;
  };
  const chat = {
    lines,
    user: (content, more, parent) => add('user', { message: { role: 'user', content }, ...more }, parent),
    claude: (text, parent) => add('assistant', { message: { id: `m${count}`, role: 'assistant', content: [{ type: 'text', text }] } }, parent),
    step: (id, message, parent) =>
      add('assistant', { message: { id: message, role: 'assistant', content: [{ type: 'tool_use', id, name: 'Read', input: { file_path: `C:\\app\\${id}.md` } }] } }, parent),
    result: (id, step) => add('user', { sourceToolAssistantUUID: step, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: `text of ${id}` }] } }, step),
    note: (line) => lines.push(line),
    /** keep: how many of the last messages Claude still knows word for word. */
    shorten(keep) {
      const kept = lines.filter((line) => line.uuid).slice(-keep).map((line) => line.uuid);
      const boundary = add('system', { subtype: 'compact_boundary', content: 'Conversation compacted', logicalParentUuid: last }, null);
      const anchor = `00000000-0000-4000-8000-${String(count + 1).padStart(12, '0')}`;
      Object.assign(lines.at(-1), {
        compactMetadata: {
          trigger: 'auto',
          preservedSegment: { headUuid: kept[0], anchorUuid: anchor, tailUuid: kept.at(-1) },
          preservedMessages: { anchorUuid: anchor, uuids: kept, allUuids: kept },
        },
      });
      return add('user', { isCompactSummary: true, isVisibleInTranscriptOnly: true, message: { role: 'user', content: 'This session is being continued' } }, boundary);
    },
    text: () => lines.map((line) => `${JSON.stringify(line)}\n`).join(''),
  };
  return chat;
}

function onDisk(text) {
  const home = mkdtempSync(path.join(tmpdir(), 'eh-older-'));
  mkdirSync(path.join(home, 'projects', 'one'), { recursive: true });
  mkdirSync(path.join(home, 'projects', 'two'));
  const file = path.join(home, 'projects', 'one', `${ID}.jsonl`);
  writeFileSync(file, text);
  return { home, file, chats: new ClaudeChats({ sdk: { getSessionMessages }, home }) };
}

const shown = (rows) => itemsFromRows(rows, { cwd: 'C:\\app' }).map((item) => (item.kind === 'tool' ? `${item.title} ${item.status}` : item.text));
const DIVIDER = 'Claude shortened the chat here and kept a summary';

function longChat() {
  const chat = writer();
  chat.note({ type: 'mode', mode: 'default', sessionId: ID });
  chat.user('First words');
  const answer = chat.claude('Hello');
  chat.user('A message that was taken back');
  chat.claude('An answer nobody wants');
  chat.user('What it says now', {}, answer);
  chat.user('Said by a helper', { isSidechain: true });
  chat.user('Not for you', { isMeta: true });
  chat.note({ type: 'api-request-blob', data: '"compact_boundary" "isCompactSummary":true' });
  // Two steps at once: Claude goes on from only one of the results.
  const one = chat.step('a', 'both');
  const two = chat.step('b', 'both');
  chat.result('a', one);
  chat.result('b', two);
  chat.claude('Read both');
  const first = chat.shorten(1);
  chat.user('Second part');
  chat.claude('Going on');
  const second = chat.shorten(2);
  chat.user('Third part');
  return { chat, first, second };
}

test('the way back goes stretch by stretch to the first message, along the branch that counts', async () => {
  const { chat, first, second } = longChat();
  const { chats } = onDisk(chat.text());
  const middle = await chats.before(ID, second);
  assert.deepEqual(shown(middle), [DIVIDER, 'Second part', 'Going on']);
  assert.equal(middle[0].uuid, first);
  assert.deepEqual(shown(await chats.before(ID, first)), ['First words', 'Hello', 'What it says now', 'Reading a.md ok', 'Reading b.md ok', 'Read both']);
  await assert.rejects(chats.before(ID, 'unknown'), /not in the file/);
});

test('a file that grows, moves, is written again or goes away', async () => {
  const { chat, first, second } = longChat();
  const { chats, home, file } = onDisk(chat.text());
  await chats.before(ID, first);

  // Still being written: the last line is only half there.
  const before = chat.lines.length;
  chat.user('x'.repeat(3_000_000)); // longer than what is read at once
  const third = chat.shorten(1);
  const more = chat.lines.slice(before).map((line) => JSON.stringify(line)).join('\n');
  appendFileSync(file, more.slice(0, -40));
  await assert.rejects(chats.before(ID, third));
  appendFileSync(file, `${more.slice(-40)}\n`);
  assert.deepEqual(shown(await chats.before(ID, third)).map((text) => text.length), [DIVIDER.length, 'Third part'.length, 3_000_000]);

  const moved = path.join(home, 'projects', 'two', `${ID}.jsonl`);
  renameSync(file, moved);
  assert.equal(shown(await chats.before(ID, second)).length, 3);

  writeFileSync(moved, `${JSON.stringify({ type: 'mode', note: 'y'.repeat(4_000_000) })}\n${chat.text()}`);
  assert.equal(shown(await chats.before(ID, second)).length, 3);

  rmSync(moved);
  await assert.rejects(chats.before(ID, second), /file of this chat is gone/);
});

test('a stretch without a beginning of its own goes on further up', async () => {
  const chat = writer();
  const said = chat.user('First words');
  chat.claude('Hello');
  chat.shorten(1);
  chat.user('Taken back, with the summary');
  chat.claude('Gone', said); // from before the summary
  const next = chat.shorten(1);
  const { chats } = onDisk(chat.text());
  assert.deepEqual(shown(await chats.before(ID, next)), ['First words', 'Gone']);
});

// ---- Through the engine ----

const row = (type, content, second, extra = {}) => ({
  type, uuid: `r${second}`, message: { content }, parent_tool_use_id: null, timestamp: new Date(Date.UTC(2026, 0, 1, 0, 0, second)).toISOString(), ...extra,
});
const summary = (second, uuid = `s${second}`) => row('user', 'This session is being continued', second, { uuid, isCompactSummary: true, is_meta: true });

function setup(parts) {
  const claude = fakeClaude();
  const folder = mkdtempSync(path.join(tmpdir(), 'eh-older-'));
  const file = { newest: parts.newest, before: parts.before, changedAt: 1, asked: 0, wait: null };
  const chats = {
    open: async () => new Map(),
    changedAt: async () => file.changedAt,
    read: async () => structuredClone(file.newest),
    before: async (_id, uuid) => {
      file.asked++;
      await file.wait;
      if (!file.before[uuid]) throw new Error('The file of this chat is gone.');
      return structuredClone(file.before[uuid]);
    },
  };
  const engine = new Engine({ query: claude.query, saves: new Saves(folder), makeFolder: async () => folder, chats });
  const events = [];
  engine.on('event', (event) => events.push(structuredClone(event)));
  const sync = (more = {}) =>
    engine.syncChats([{ id: 'a', title: 'Long', cwd: folder, mode: '', model: '', effort: '', createdAt: 1, updatedAt: file.changedAt, archived: false, byPerson: true, listed: null, before: [], ...more }]);
  const texts = () => engine.transcript('a').map((item) => item.text ?? item.title);
  return { ...claude, engine, events, file, sync, texts };
}

const twoParts = () => ({
  newest: [summary(20), row('assistant', [{ type: 'text', text: 'Kept' }], 12), row('user', 'New', 21)],
  before: {
    s20: [summary(9), row('user', 'Middle', 10), row('assistant', [{ type: 'text', text: 'Kept' }], 12)],
    s9: [row('user', 'Oldest', 1), row('assistant', [{ type: 'tool_use', id: 't', name: 'Read', input: { file_path: 'a.md' } }], 2), row('user', [{ type: 'tool_result', tool_use_id: 't', content: 'text' }], 3)],
  },
});

test('older messages come before what is shown, once, and only when asked for', async () => {
  const { engine, file, sync, texts } = setup(twoParts());
  await sync();
  assert.deepEqual((await engine.older('a')).items.map((item) => item.text), [DIVIDER, 'Middle']); // also when nobody opened it yet
  assert.deepEqual(texts(), [DIVIDER, 'Middle', DIVIDER, 'Kept', 'New']);
  const [one, same] = await Promise.all([engine.older('a'), engine.older('a')]);
  assert.equal(one, same);
  assert.deepEqual(one.items.map((item) => item.text ?? item.output), ['Oldest', 'text']);
  assert.equal(one.more, false);
  assert.deepEqual(await engine.older('a'), { items: [], more: false });
  assert.equal(file.asked, 2);
  assert.deepEqual(texts().slice(0, 4), ['Oldest', 'Reading a.md', DIVIDER, 'Middle']);
  engine.shutdown();
});

test('a very long stretch is handed over in parts', async () => {
  const parts = twoParts();
  parts.before.s20 = Array.from({ length: 1000 }, (_, n) => row('user', `Message ${n}`, 100 + n));
  const { engine, sync } = setup(parts);
  await sync();
  const sizes = [];
  let first = '';
  for (let more = true; more; ) {
    const part = await engine.older('a');
    sizes.push(part.items.length);
    first = part.items[0].text;
    more = part.more;
  }
  assert.deepEqual([sizes, first], [[400, 400, 200], 'Message 0']);
  engine.shutdown();
});

test('older messages and what happens meanwhile do not get in each other’s way', async () => {
  const { engine, runs, file, sync, texts, events } = setup(twoParts());
  await sync();
  await engine.watch('a');
  let go;
  file.wait = new Promise((done) => (go = done));
  const older = engine.older('a');
  await engine.send('a', 'Next question');
  runs[0].say({ ...says('m1', { type: 'text', text: 'Next answer' }), session_id: 'a' });
  runs[0].say({ type: 'system', subtype: 'compact_boundary', uuid: 'b1', session_id: 'a' });
  runs[0].say({ ...ok, session_id: 'a' });
  await tick();
  go();
  assert.equal((await older).items.length, 2);
  assert.deepEqual(texts(), [DIVIDER, 'Middle', DIVIDER, 'Kept', 'New', 'Next question', 'Next answer', DIVIDER]);
  assert.ok(!events.some((event) => event.item?.text === 'Middle')); // the page gets those as the answer

  // It goes on in another file while the next part is being read.
  file.wait = new Promise((done) => (go = done));
  const late = engine.older('a');
  engine.syncChats([{ id: 'c', title: 'Long', cwd: '.', mode: '', model: '', effort: '', createdAt: 1, updatedAt: 5, archived: false, byPerson: true, listed: null, before: ['a'] }]);
  go();
  assert.deepEqual(await late, { items: [], more: true });
  assert.ok(!texts().includes('Oldest'));
  engine.shutdown();
});

test('a part that cannot be read can be asked for again', async () => {
  const parts = twoParts();
  const { s20 } = parts.before;
  delete parts.before.s20;
  const { engine, file, sync } = setup(parts);
  await sync();
  await assert.rejects(engine.older('a'), /file of this chat is gone/);
  file.before.s20 = s20;
  assert.equal((await engine.older('a')).items.length, 2);
  engine.shutdown();
});

test('nothing is lost when the Claude app shortens a chat between two looks at it', async () => {
  const { engine, file, sync, texts, events } = setup(twoParts());
  await sync();
  await engine.watch('a');
  file.newest = [summary(15, 'later'), row('user', 'Kept too', 32), row('assistant', [{ type: 'text', text: 'Newest' }], 33)];
  file.before.later = [summary(20), row('user', 'New', 21), row('user', 'Never seen here', 30), row('user', 'Kept too', 32)];
  file.changedAt = 2;
  events.length = 0;
  await sync();
  assert.deepEqual(events.filter((event) => event.type === 'item').map((event) => event.item.text), ['Never seen here', 'Kept too', DIVIDER, 'Newest']);
  assert.deepEqual(texts(), [DIVIDER, 'Kept', 'New', 'Never seen here', 'Kept too', DIVIDER, 'Newest']);
  file.changedAt = 3;
  file.newest.push(row('user', 'And on', 34));
  await sync();
  assert.deepEqual(texts().slice(-2), ['Newest', 'And on']);
  engine.shutdown();
});

test('a chat that became ours still leads back to what was said in its old file', async () => {
  const { file, ...parts } = setup(twoParts());
  parts.engine.shutdown();
  const folder = mkdtempSync(path.join(tmpdir(), 'eh-older-'));
  const saves = new Saves(folder);
  const saved = { id: 'x', name: 'Ours', cwd: folder, sessionId: 'new', sessions: ['a', 'new'], imported: false, createdAt: 1, updatedAt: 1, past: { chat: 'a', summary: 's20' } };
  saves.saveAgents(() => [saved]);
  saves.saveItems('x', () => [{ id: 's20', kind: 'notice', tone: 'divider', text: DIVIDER, at: 1 }, { id: 'n', kind: 'user', text: 'New', at: 2 }]);
  saves.flush();
  const asked = [];
  const chats = { open: async () => new Map(), before: async (id, uuid) => (asked.push(id), twoParts().before[uuid]) };
  const claude = fakeClaude();
  const engine = new Engine({ query: claude.query, saves: new Saves(folder), makeFolder: async () => folder, chats });
  assert.equal((await engine.older('x')).more, true);
  assert.equal((await engine.older('x')).more, false);
  assert.deepEqual(asked, ['a', 'a']);
  assert.deepEqual(engine.transcript('x').map((item) => item.text ?? item.title), ['Oldest', 'Reading a.md', DIVIDER, 'Middle', 'Kept', DIVIDER, 'New']);
  // Those are in Claude's own file, so they are not saved here as well, and can be read again next time.
  await engine.send('x', 'More');
  engine.shutdown();
  assert.deepEqual(new Saves(folder).loadItems('x').map((item) => item.text), [DIVIDER, 'New', 'More']);
  assert.deepEqual(new Saves(folder).loadAgents()[0].past, { chat: 'a', summary: 's20' });
});

test('a chat made here has nothing older', async () => {
  const { engine } = setup(twoParts());
  const { id } = await engine.create({ prompt: 'Go' });
  assert.deepEqual(await engine.older(id), { items: [], more: false });
  engine.shutdown();
});

test('the page puts older messages in front, also while new ones arrive', async () => {
  let listen;
  let answer;
  const bridge = {
    onEvent: (fn) => (listen = fn),
    list: async () => [{ id: 'a' }], auth: async () => ({}),
    transcript: async () => [{ id: '5', kind: 'user', text: 'five' }],
    older: () => new Promise((done) => (answer = done)),
  };
  const store = createStore(bridge);
  const seen = [];
  store.subscribe((change) => change.type === 'older' && seen.push(change.items.map((item) => item.id)));
  await store.load();
  await store.loadTranscript('a');
  assert.equal(store.hasOlder('a'), true);
  const [one, same] = [store.loadOlder('a'), store.loadOlder('a')];
  listen({ type: 'item', id: 'a', item: { id: '6', kind: 'assistant', text: 'si' } });
  answer({ items: [{ id: '4' }, { id: '5' }], more: true });
  assert.deepEqual([await one, await same], [true, true]);
  listen({ type: 'delta', id: 'a', itemId: '6', text: 'x' });
  assert.deepEqual(store.items('a').map((item) => item.id), ['4', '5', '6']);
  assert.equal(store.items('a')[2].text, 'six');
  const last = store.loadOlder('a');
  answer({ items: [{ id: '3' }], more: false });
  await last;
  assert.equal(store.hasOlder('a'), false);
  assert.equal(await store.loadOlder('a'), false);
  assert.deepEqual(seen, [['4'], ['3']]);
});
