// When a chat was last used: by you or by Claude, here or in the Claude app. Opening the app or a chat does not count.
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Engine } from '../src/main/engine.js';
import { ChatFiles } from '../src/main/older.js';
import { Saves } from '../src/main/saves.js';
import { lastUsed, usedWord } from '../src/renderer/ui/words.js';
import { fakeClaude, ok, says, tick } from './fakes.js';

const MIN = 60_000;
const when = (second) => Date.UTC(2026, 0, 1, 12, 0, second);
const line = (type, content, second, more = {}) => ({ type, message: { role: type, content }, timestamp: new Date(when(second)).toISOString(), ...more });
const text = (lines) => lines.map((one) => `${JSON.stringify(one)}\n`).join('');

/** A chat's file with these lines. */
function saved(lines) {
  const home = mkdtempSync(path.join(tmpdir(), 'eh-used-'));
  mkdirSync(path.join(home, 'projects', 'one'), { recursive: true });
  const file = path.join(home, 'projects', 'one', 'chat.jsonl');
  writeFileSync(file, text(lines));
  const files = new ChatFiles({ home });
  return { home, file, ask: async (stamp = 1) => (await files.lastSaid([{ id: 'chat', stamp }]))[0] };
}

test('the words for when a chat was last used', () => {
  const now = new Date(2026, 11, 30, 15, 0).getTime();
  const word = (...at) => usedWord(new Date(...at).getTime(), now);
  assert.equal(usedWord(0, now), '');
  assert.equal(usedWord(undefined, now), '');
  assert.equal(usedWord(now + 5000, now), 'Just now'); // two clocks never quite agree
  assert.equal(usedWord(now - MIN + 1, now), 'Just now');
  assert.equal(usedWord(now - MIN, now), '1 min ago');
  assert.equal(word(2026, 11, 30, 14, 1), '59 min ago');
  assert.equal(word(2026, 11, 30, 14, 0), '1 h ago');
  assert.equal(word(2026, 11, 30, 0, 5), '14 h ago');
  assert.equal(word(2026, 11, 29, 23, 55), 'Yesterday');
  assert.equal(word(2026, 11, 29, 0, 1), 'Yesterday');
  assert.equal(word(2026, 11, 28, 23, 0), '2 days ago');
  assert.equal(word(2026, 11, 24, 23, 0), '6 days ago');
  assert.equal(word(2026, 11, 23, 23, 0), '23 Dec');
  assert.equal(word(2026, 0, 2), '2 Jan');
  assert.equal(word(2025, 11, 12), '12 Dec 2025');
  // Late at night, "yesterday" would be three hours ago.
  const night = new Date(2026, 11, 30, 1, 0).getTime();
  assert.equal(usedWord(night - 3 * 60 * MIN, night), '3 h ago');
  assert.equal(usedWord(night - 7 * 60 * MIN, night), 'Yesterday');
  assert.equal(usedWord(night - 20 * MIN, night), '20 min ago');
  assert.equal(lastUsed(0, now), '');
  assert.equal(lastUsed(now - 5 * MIN, now), 'Last used 5 min ago');
  assert.equal(lastUsed(now - 24 * 60 * MIN, now), 'Last used yesterday');
  assert.equal(lastUsed(new Date(2026, 11, 12).getTime(), now), 'Last used 12 Dec');
});

test('only what you or Claude said counts, not what else is written in the file', async () => {
  const hello = [line('user', 'Hello', 1), line('assistant', [{ type: 'text', text: 'Hi' }], 2)];
  const cases = {
    nothing: [[], 0],
    talk: [hello, 2],
    you: [[...hello, line('user', 'And now?', 3)], 3],
    step: [[...hello, line('assistant', [{ type: 'tool_use', id: 't', name: 'Read', input: {} }], 4)], 4],
    'title and settings': [[...hello, { type: 'custom-title', customTitle: 'Name' }, { type: 'mode', mode: 'plan', timestamp: new Date(when(50)).toISOString() }], 2],
    'opened again': [[...hello, line('user', 'Continue from where you left off.', 50, { isMeta: true }), line('assistant', [{ type: 'text', text: 'No response requested.' }], 51, { message: { model: '<synthetic>', content: [{ type: 'text', text: 'No response requested.' }] } })], 2],
    helper: [[...hello, line('assistant', [{ type: 'text', text: 'Found it' }], 50, { isSidechain: true })], 2],
    result: [[...hello, line('user', [{ type: 'tool_result', tool_use_id: 't', content: 'text' }], 50)], 2],
    'end of a command': [[...hello, line('user', '<task-notification>done</task-notification>', 50, { origin: { kind: 'task-notification' } })], 2],
    shortened: [[...hello, line('user', 'This session is being continued', 50, { isCompactSummary: true })], 2],
  };
  for (const [name, [lines, second]] of Object.entries(cases)) assert.equal(await saved(lines).ask(), second && when(second), name);
});

test('it is found however much comes after it, and after a line that was cut off', async () => {
  const bulk = (kilobytes) => line('user', [{ type: 'tool_result', tool_use_id: 't', content: 'ä'.repeat(kilobytes * 512) }], 60);
  for (const sizes of [[63], [64], [65], [30, 40, 50], [700, 900], [1100, 1100, 1100]]) {
    assert.equal(await saved([line('user', 'First', 1), line('user', 'Grüße', 7), ...sizes.map(bulk)]).ask(), when(7), sizes.join());
  }
  const long = saved([line('user', 'x'.repeat(200_000), 9)]);
  assert.equal(await long.ask(), when(9));
  const cut = saved([line('user', 'Hello', 3)]);
  appendFileSync(cut.file, '{"type":"assistant","message":{"content":[{"type":"te');
  assert.equal(await cut.ask(), when(3));
});

test('a file is only read again when it changed, and is found again when it moved', async () => {
  const { home, file, ask } = saved([line('user', 'Hello', 1)]);
  assert.equal(await ask(1), when(1));
  appendFileSync(file, text([line('user', 'More', 5)]));
  assert.equal(await ask(1), when(1));
  assert.equal(await ask(2), when(5));
  mkdirSync(path.join(home, 'projects', 'two'));
  const moved = path.join(home, 'projects', 'two', 'chat.jsonl');
  renameSync(file, moved);
  appendFileSync(moved, text([line('user', 'Even more', 6)]));
  assert.equal(await ask(3), when(6));
  assert.equal(await new ChatFiles({ home }).lastSaid([{ id: 'other', stamp: 1 }]).then(([at]) => at), 0);
});

function setup(dir = mkdtempSync(path.join(tmpdir(), 'eh-used-'))) {
  const claude = fakeClaude();
  const engine = new Engine({ query: claude.query, saves: new Saves(dir), makeFolder: async () => dir, chats: { read: async () => [], open: async () => new Map() } });
  const events = [];
  engine.on('event', (event) => events.push(structuredClone(event)));
  const used = (id) => engine.list().find((agent) => agent.id === id).usedAt;
  return { ...claude, engine, events, dir, used };
}

const chat = (more) => ({ id: 'a', title: 'Slip app', cwd: tmpdir(), mode: '', model: '', effort: '', createdAt: 1, updatedAt: 900, usedAt: 500, archived: false, byPerson: true, listed: null, before: [], ...more });

/** One question and its answer, in a new chat. */
async function talk({ engine, runs }) {
  const { id } = await engine.create({ name: 'One' });
  engine.send(id, 'Hello');
  await tick();
  runs[0].say(says('m1', { type: 'text', text: 'Hi' }));
  runs[0].say(ok);
  await tick();
  return id;
}

test('a chat made here remembers it over a restart, and looking at it changes nothing', async () => {
  const first = setup();
  const empty = await first.engine.create({ name: 'Empty' });
  assert.equal(empty.usedAt, 0);
  const before = Date.now();
  const id = await talk(first);
  const usedAt = first.used(id);
  assert.ok(usedAt >= before && usedAt <= Date.now());
  assert.equal(first.events.findLast((event) => event.agent?.id === id).agent.usedAt, usedAt);
  first.engine.shutdown();
  await tick();

  const again = setup(first.dir);
  assert.deepEqual([again.used(empty.id), again.used(id)], [0, usedAt]);
  again.engine.transcript(id);
  again.engine.markSeen(id);
  again.engine.rename(id, 'Another name');
  await again.engine.setMode(id, 'plan');
  assert.equal(again.used(id), usedAt);
  again.engine.shutdown();
});

test('what Claude Code says by itself does not count', async () => {
  const chats = setup();
  const id = await talk(chats);
  const usedAt = chats.used(id);
  await tick(10);
  chats.runs[0].say({ type: 'assistant', parent_tool_use_id: null, message: { id: 'm2', model: '<synthetic>', content: [{ type: 'text', text: 'No response requested.' }] } });
  await tick();
  assert.equal(chats.used(id), usedAt);
  chats.engine.shutdown();
});

test('chats saved before this was kept find out from what they still have', async () => {
  const first = setup();
  const id = await talk(first);
  first.engine.shutdown();
  const file = path.join(first.dir, 'agents.json');
  const old = JSON.parse(readFileSync(file, 'utf8')).map(({ usedAt, ...agent }) => ({ ...agent, updatedAt: Date.now() + 9 * MIN }));
  writeFileSync(file, JSON.stringify(old));
  const again = setup(first.dir);
  assert.equal(again.used(id), again.engine.transcript(id).at(-1).at);
  again.engine.shutdown();
  assert.equal(JSON.parse(readFileSync(file, 'utf8'))[0].usedAt, again.used(id));
});

test('it follows the Claude app, and a date of the file that is newer means nothing', async () => {
  const { engine, events, used } = setup();
  await engine.syncChats([chat()]);
  assert.equal(used('a'), 500);
  await engine.syncChats([chat({ updatedAt: 5000 })]);
  assert.equal(used('a'), 500);
  await engine.syncChats([chat({ updatedAt: 6000, usedAt: 5500 })]);
  assert.equal(used('a'), 5500);
  assert.equal(events.at(-1).agent.usedAt, 5500);
  const count = events.length;
  await engine.syncChats([chat({ updatedAt: 6000, usedAt: 5500 })]);
  await engine.syncChats([chat({ updatedAt: 6000, usedAt: 0 })]); // could not be read this time
  assert.equal(events.length, count);
  assert.equal(used('a'), 5500);
  engine.hide('a');
  assert.deepEqual(engine.hidden().map((hidden) => hidden.usedAt), [5500]);
  engine.shutdown();
});
