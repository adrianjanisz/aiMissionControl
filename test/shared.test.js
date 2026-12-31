// Chats that other Claude windows also use.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { toModels } from '../src/main/claude.js';
import { Engine } from '../src/main/engine.js';
import { Saves } from '../src/main/saves.js';
import { EFFORTS } from '../src/renderer/efforts.js';
import { command, ended, fakeClaude, ok, says, tick } from './fakes.js';

const folder = mkdtempSync(path.join(tmpdir(), 'eh-shared-'));
const DAY = 86_400_000;

/** Stands in for the chats Claude Code keeps. The test plays the Claude app. */
function fakeChats() {
  const saved = new Map(); // id -> { chat, rows }
  const chats = {
    reads: 0, renamed: [], doing: {},
    open: async () => new Map(Object.entries(chats.doing)),
    list: () => [...saved.values()].map(({ chat }) => ({ ...chat })),
    opened: [],
    handOver: async (id) => { if (chats.refuse) throw new Error(chats.refuse); chats.opened.push([id, saved.get(id).chat.title]); },
    changedAt: async (id) => saved.get(id)?.chat.updatedAt ?? 0,
    read: async (id) => { chats.reads++; return structuredClone(saved.get(id).rows); },
    rename: async (id, title) => { chats.renamed.push([id, title]); saved.get(id).chat.title = title; },
    /** Somebody writes in a chat outside this app. */
    write(id, type, content, time = Date.now() + 5) {
      const entry = saved.get(id);
      entry.rows.push({ type, uuid: `${id}-${entry.rows.length}`, message: { content }, parent_tool_use_id: null, timestamp: new Date(time).toISOString() });
      entry.chat.updatedAt = time;
    },
    add(id, title, extra = {}) {
      saved.set(id, { chat: { id, title, cwd: folder, mode: '', model: '', effort: '', createdAt: 1, updatedAt: 1, archived: false, byPerson: true, listed: null, before: [], ...extra }, rows: [] });
      chats.write(id, 'user', 'Build the slip app', Date.now() - DAY);
      chats.write(id, 'assistant', [{ type: 'text', text: 'Built.' }], Date.now() - DAY + 1000);
    },
    change: (id, changes) => Object.assign(saved.get(id).chat, changes),
    lose: (id) => saved.delete(id),
  };
  return chats;
}

function setup({ dir = mkdtempSync(path.join(tmpdir(), 'eh-test-')), chats = fakeChats(), ...rest } = {}) {
  const claude = fakeClaude();
  const engine = new Engine({ query: claude.query, saves: new Saves(dir), makeFolder: async () => folder, chats, ...rest });
  const events = [];
  engine.on('event', (event) => events.push(structuredClone(event)));
  const names = () => engine.list().map((agent) => agent.name);
  const texts = (id) => engine.transcript(id).map((item) => item.text ?? item.title);
  return { ...claude, engine, events, chats, dir, names, texts };
}

test('chats from the Claude app get a planet, and their history is read when one is opened', async () => {
  const { engine, chats, names, texts, events } = setup();
  chats.add('a', 'Slip app');
  chats.add('b', 'Started by a program', { byPerson: false });
  chats.add('c', 'Archived', { archived: true });
  await engine.syncChats(chats.list());
  await engine.syncChats(chats.list());
  assert.deepEqual(names(), ['Slip app']);
  assert.equal(events.length, 1); // looking again changes nothing
  assert.equal(chats.reads, 0);
  await engine.watch('a');
  assert.deepEqual(texts('a'), ['Build the slip app', 'Built.']);
  assert.equal(events.length, 1); // the page asks for the history itself
  engine.shutdown();
});

test('a chat goes on here as the same chat, after asking about its folder settings once', async () => {
  let asked = 0;
  const { engine, chats, runs, texts } = setup({ trustFolder: async () => { asked++; return true; } });
  chats.add('a', 'Slip app');
  await engine.syncChats(chats.list());
  await Promise.all([engine.send('a', 'Add a button'), engine.send('a', 'A blue one')]);
  await tick();
  assert.equal(runs.length, 1);
  assert.equal(runs[0].options.resume, 'a');
  assert.deepEqual(runs[0].options.settingSources, ['user', 'project', 'local']);
  assert.deepEqual(runs[0].received, ['Add a button', 'A blue one']);
  assert.deepEqual(texts('a'), ['Build the slip app', 'Built.', 'Add a button', 'A blue one']);
  runs[0].say({ ...ok, session_id: 'a' });
  await tick();
  await engine.send('a', 'Thanks');
  assert.equal(asked, 1);
  assert.equal(runs.length, 1);
  engine.shutdown();
});

test('what is said in the Claude app shows up here, and the next message builds on it', async () => {
  const { engine, chats, runs, texts, events } = setup();
  chats.add('a', 'Slip app');
  await engine.syncChats(chats.list());
  await engine.watch('a');
  await engine.send('a', 'Add a button');
  runs[0].say({ ...says('m1', { type: 'text', text: 'Added.' }), session_id: 'a' });
  runs[0].say({ ...ok, session_id: 'a' });
  await tick();
  // What our own process saved must not appear twice.
  chats.write('a', 'user', 'Add a button', Date.now() - 50);
  chats.write('a', 'assistant', [{ type: 'text', text: 'Added.' }], Date.now() - 40);
  await engine.syncChats(chats.list());
  assert.deepEqual(texts('a'), ['Build the slip app', 'Built.', 'Add a button', 'Added.']);
  assert.equal(runs[0].closed, false);

  await tick(20);
  chats.write('a', 'user', 'Make it red', Date.now());
  events.length = 0;
  await engine.syncChats(chats.list());
  assert.deepEqual(texts('a').slice(-1), ['Make it red']);
  assert.deepEqual(events.filter((event) => event.type === 'item').map((event) => event.item.text), ['Make it red']);
  assert.equal(runs[0].closed, true); // that process has not heard of red
  await engine.send('a', 'And round');
  assert.equal(runs.length, 2);
  assert.equal(runs[1].options.resume, 'a');
  engine.shutdown();
});

test('a message sent before the folder watcher noticed still builds on the newest chat', async () => {
  const { engine, chats, texts } = setup();
  chats.add('a', 'Slip app');
  await engine.syncChats(chats.list());
  await engine.watch('a');
  chats.write('a', 'user', 'Make it red');
  await engine.send('a', 'And round');
  assert.deepEqual(texts('a').slice(-2), ['Make it red', 'And round']);
  engine.shutdown();
});

test('names follow the Claude app, but a name given here stays', async () => {
  const { engine, chats, names } = setup();
  chats.add('a', 'Slip app');
  await engine.syncChats(chats.list());
  chats.change('a', { title: 'Packing lists' });
  await engine.syncChats(chats.list());
  assert.deepEqual(names(), ['Packing lists']);
  engine.rename('a', 'My lists');
  assert.deepEqual(chats.renamed, [['a', 'My lists']]);
  chats.change('a', { title: 'Packing lists' }); // the Claude app writes its own name back
  await engine.syncChats(chats.list());
  assert.deepEqual(names(), ['My lists']);
  chats.change('a', { title: 'Named there on purpose' });
  await engine.syncChats(chats.list());
  assert.deepEqual(names(), ['Named there on purpose']);
  engine.shutdown();
});

test('a chat deleted or archived in the Claude app leaves the map', async () => {
  const { engine, chats, names, events } = setup();
  chats.add('a', 'One');
  chats.add('b', 'Two');
  await engine.syncChats(chats.list());
  chats.lose('a');
  chats.change('b', { archived: true });
  await engine.syncChats(chats.list());
  assert.deepEqual(names(), []);
  assert.deepEqual(events.filter((event) => event.type === 'removed').map((event) => event.id), ['a', 'b']);
  chats.change('b', { archived: false });
  await engine.syncChats(chats.list());
  assert.deepEqual(names(), ['Two']);
  engine.shutdown();
});

test('chats made here are left alone, and an imported one is not copied to disk', async () => {
  const chats = fakeChats();
  const first = setup({ chats });
  const { id } = await first.engine.create({ name: 'Mine', prompt: 'Go' });
  chats.add('a', 'Slip app');
  await first.engine.syncChats(chats.list());
  await first.engine.watch('a');
  first.runs[0].say({ ...ok, session_id: 'own-1' });
  await tick();
  first.engine.shutdown();

  const again = setup({ chats, dir: first.dir });
  assert.equal(new Saves(first.dir).release('a'), null);
  await again.engine.syncChats(chats.list());
  assert.deepEqual(again.names(), ['Mine', 'Slip app']);
  assert.deepEqual(again.texts(id), ['Go']);
  await again.engine.watch('a');
  assert.deepEqual(again.texts('a'), ['Build the slip app', 'Built.']);
  again.engine.shutdown();
});

test('a chat the Claude app is working on is locked here until it is done', async () => {
  const { engine, chats, runs, events, texts } = setup();
  const now = () => { const { status, activity, elsewhere } = engine.list()[0]; return [status, activity, elsewhere]; };
  chats.add('a', 'Slip app');
  await engine.syncChats(chats.list());
  await engine.watch('a');
  chats.doing.a = 'idle'; // open there, but quiet
  engine.syncOpen(await chats.open());
  assert.deepEqual(now(), ['idle', '', '']);

  chats.doing.a = 'busy'; // not noticed yet when the message is sent
  await assert.rejects(engine.send('a', 'Me too'), /still working on this chat in the Claude app/);
  await assert.rejects(engine.remove('a'), /Stop it there first/);
  assert.deepEqual(now(), ['working', 'In the Claude app', 'busy']);
  assert.equal(runs.length, 0);
  assert.equal(engine.isBusy(), false); // closing the window has nothing to wait for

  // Its steps can be followed from here.
  chats.write('a', 'assistant', [{ type: 'tool_use', id: 't1', name: 'Bash', input: { description: 'Run the tests', command: 'npm test' } }]);
  await engine.syncChats(chats.list());
  const step = () => engine.transcript('a').at(-1);
  assert.deepEqual([step().title, step().status], ['Run the tests', 'running']);
  chats.doing.a = 'waiting';
  engine.syncOpen(await chats.open());
  assert.deepEqual(now(), ['needs', 'In the Claude app', 'waiting']);

  await tick(10);
  chats.write('a', 'user', [{ type: 'tool_result', tool_use_id: 't1', content: 'passed' }]);
  delete chats.doing.a;
  await engine.syncChats(chats.list());
  engine.syncOpen(await chats.open());
  assert.deepEqual(now(), ['idle', '', '']);
  assert.deepEqual([step().status, step().output], ['ok', 'passed']);
  events.length = 0;
  await engine.send('a', 'Now me');
  assert.equal(texts('a').at(-1), 'Now me');
  engine.shutdown();
});

test('a chat made here opens in the Claude app as the same chat, under its own name', async () => {
  const { engine, chats, runs, names, texts } = setup({ closingTime: 5 });
  const { id } = await engine.create({ name: 'My essay' });
  await assert.rejects(engine.openInClaude(id), /Send a message first/);
  await engine.send(id, 'Go');
  await assert.rejects(engine.openInClaude(id), /still working here/);
  chats.add('own-1', 'Go', { byPerson: false });
  runs[0].say({ ...says('m1', { type: 'text', text: 'Done.' }), session_id: 'own-1' });
  runs[0].say({ ...ok, session_id: 'own-1' });
  await tick();
  await engine.syncChats(chats.list());
  assert.deepEqual(names(), ['My essay']); // the saved chat's own name is only a guess
  assert.equal(engine.list()[0].canOpen, true);

  chats.refuse = 'Not signed in';
  await assert.rejects(engine.openInClaude(id), /Not signed in/);
  chats.refuse = '';
  await engine.openInClaude(id);
  assert.deepEqual(chats.opened, [['own-1', 'My essay']]);
  assert.equal(runs[0].closed, true);

  await tick(10);
  chats.write('own-1', 'user', 'Longer please', Date.now());
  await engine.syncChats(chats.list());
  await engine.watch(id);
  assert.deepEqual(names(), ['My essay']); // one planet, not two
  assert.deepEqual(texts(id), ['Go', 'Done.', 'Longer please']);
  engine.shutdown();
});

test('a hidden chat stays off the map, also after a restart, until it is shown again', async () => {
  const chats = fakeChats();
  const first = setup({ chats });
  chats.add('a', 'Slip app');
  await first.engine.syncChats(chats.list());
  first.engine.hide('a');
  assert.deepEqual(first.events.slice(-2), [{ type: 'removed', id: 'a' }, { type: 'hidden' }]);
  first.engine.shutdown();

  const again = setup({ chats, dir: first.dir });
  chats.write('a', 'user', 'Go on');
  await again.engine.syncChats(chats.list());
  assert.deepEqual(again.names(), []);
  assert.deepEqual(again.events, []);
  assert.deepEqual(again.engine.hidden(), [{ id: 'a', name: 'Slip app', cwd: folder, usedAt: 0 }]);
  again.engine.unhide('a');
  assert.deepEqual(again.names(), ['Slip app']);
  await again.engine.watch('a');
  assert.equal(again.texts('a').at(-1), 'Go on');

  await again.engine.send('a', 'Work');
  assert.throws(() => again.engine.hide('a'), /still working/);
  again.engine.shutdown();
});

test('deleting a chat that is only hidden elsewhere updates the list of hidden ones', async () => {
  const { engine, chats, events } = setup();
  chats.add('a', 'Slip app');
  await engine.syncChats(chats.list());
  engine.hide('a');
  events.length = 0;
  chats.lose('a');
  await engine.syncChats(chats.list());
  assert.deepEqual(events, [{ type: 'hidden' }]);
  assert.deepEqual(engine.hidden(), []);
  engine.shutdown();
});

test('what happened in the Claude app while this one was closed is there when it opens', async () => {
  const chats = fakeChats();
  const first = setup({ chats });
  for (const id of ['a', 'b', 'c', 'd']) chats.add(id, `Chat ${id}`, { listed: true });
  await first.engine.syncChats(chats.list());
  await first.engine.watch('a');
  first.engine.hide('b');
  first.engine.shutdown();

  chats.write('a', 'user', 'Said in the Claude app');
  chats.change('a', { title: 'New name' });
  chats.write('b', 'user', 'Said in a hidden chat');
  chats.change('c', { archived: true });
  chats.change('d', { listed: false }); // deleted there, which leaves the file
  chats.add('e', 'Made there', { listed: true });
  const again = setup({ chats, dir: first.dir });
  await again.engine.syncChats(chats.list());
  assert.deepEqual(again.names().sort(), ['Made there', 'New name']);
  assert.deepEqual(again.engine.hidden().map((chat) => chat.id), ['b']);
  await again.engine.watch('a');
  assert.equal(again.texts('a').at(-1), 'Said in the Claude app');
  again.engine.shutdown();

  // Brought back there, and nothing comes back by itself.
  chats.change('c', { archived: false });
  const third = setup({ chats, dir: first.dir });
  assert.deepEqual(third.names().sort(), ['Made there', 'New name']);
  await third.engine.syncChats(chats.list());
  assert.deepEqual(third.names().sort(), ['Chat c', 'Made there', 'New name']);
  third.engine.shutdown();
});

test('effort follows whichever app it was changed in last', async () => {
  const { engine, chats, dir, runs } = setup();
  chats.add('a', 'Slip app', { effort: 'xhigh' });
  chats.add('b', 'From a terminal');
  const levels = (from = engine) => from.list().map((agent) => agent.effort);
  await engine.syncChats(chats.list());
  assert.deepEqual(levels(), ['xhigh', 'medium']);
  await engine.setEffort('a', 'low');
  await engine.syncChats(chats.list()); // the app still says what it said before
  assert.deepEqual(levels(), ['low', 'medium']);
  await engine.send('a', 'Go on');
  await tick();
  assert.equal(runs[0].options.effort, 'low');
  runs[0].say({ ...ok, session_id: 'a' });
  await tick();
  engine.shutdown();

  chats.change('a', { effort: 'high' });
  const again = setup({ chats, dir });
  assert.deepEqual(levels(again.engine), ['low', 'medium']);
  await again.engine.syncChats(chats.list());
  assert.deepEqual(levels(again.engine), ['high', 'medium']);
  again.engine.shutdown();
});

test('chats use the model they have in the Claude app, under the name on the list here', async () => {
  const { engine, chats, runs, events } = setup();
  chats.add('a', 'Slip app', { model: 'claude-opus-5-6', effort: 'xhigh' });
  chats.add('b', 'Matchups', { model: 'claude-opus-5-5', effort: 'high' });
  chats.add('c', 'From a terminal');
  const settings = () => engine.list().map((agent) => [agent.model, agent.effort]);
  await engine.syncChats(chats.list());
  events.length = 0;
  engine.setModels(toModels([
    { value: 'default', displayName: 'Default', resolvedModel: 'claude-opus-5-6', supportsEffort: true, supportedEffortLevels: EFFORTS },
    { value: 'opus', displayName: 'Opus 5.6', resolvedModel: 'claude-opus-5-6', supportsEffort: true, supportedEffortLevels: EFFORTS },
    { value: 'claude-opus-5-5', displayName: 'Opus 5.5', resolvedModel: 'claude-opus-5-5', supportsEffort: true, supportedEffortLevels: EFFORTS, overflow: true },
    { value: 'claude-opus-4-6', displayName: 'Opus 4.6', resolvedModel: 'claude-opus-4-6', supportsEffort: true, supportedEffortLevels: ['low', 'high'], overflow: true },
  ]));
  assert.deepEqual(settings(), [['opus', 'xhigh'], ['claude-opus-5-5', 'high'], ['', 'medium']]);
  assert.deepEqual(events.map((event) => event.agent?.model ?? event.type), ['models', 'opus']);
  await engine.send('b', 'Go on');
  await tick();
  assert.equal(runs[0].options.model, 'claude-opus-5-5');

  chats.change('b', { model: 'claude-opus-5-6' });
  await engine.syncChats(chats.list());
  assert.equal(settings()[1][0], 'claude-opus-5-5'); // not while it works
  runs[0].say({ ...ok, session_id: 'b' });
  await tick();
  await engine.setModel('a', 'claude-opus-4-6'); // changed here, and the app still says what it said before
  await engine.syncChats(chats.list());
  assert.deepEqual(settings(), [['claude-opus-4-6', 'high'], ['opus', 'high'], ['', 'medium']]);
  await engine.send('b', 'And on');
  await tick();
  assert.equal(runs[1].options.model, 'claude-opus-5-6');
  engine.shutdown();
});

test('permissions follow the Claude app, but never to one that is not offered here', async () => {
  const { engine, chats, runs, dir } = setup();
  chats.add('a', 'Slip app', { mode: 'auto' });
  chats.add('b', 'Matchups', { mode: 'bypassPermissions' });
  chats.add('c', 'From a terminal');
  const modes = (from = engine) => from.list().map((agent) => agent.mode);
  await engine.syncChats(chats.list());
  assert.deepEqual(modes(), ['auto', 'default', 'default']);
  await engine.send('a', 'Go on');
  await tick();
  assert.equal(runs[0].options.permissionMode, 'auto');
  runs[0].say({ ...ok, session_id: 'a' });
  await tick();
  await engine.setMode('a', 'plan');
  chats.change('a', { mode: 'bypassPermissions' });
  await engine.syncChats(chats.list());
  assert.deepEqual(modes(), ['plan', 'default', 'default']);
  engine.shutdown();

  chats.change('a', { mode: 'acceptEdits' });
  const again = setup({ chats, dir });
  await again.engine.syncChats(chats.list());
  assert.deepEqual(modes(again.engine), ['acceptEdits', 'default', 'default']);
  again.engine.shutdown();
});

test('a chat made here keeps its settings when the Claude app first opens it', async () => {
  const { engine, chats, runs } = setup({ closingTime: 5 });
  const { id } = await engine.create({ prompt: 'Go', effort: 'low' });
  runs[0].say({ ...ok, session_id: 'own-1' });
  await tick();
  chats.add('own-1', 'Go', { mode: 'auto', model: 'claude-sonnet-5-6', effort: 'high' });
  await engine.openInClaude(id);
  await engine.syncChats(chats.list());
  assert.deepEqual([engine.list()[0].mode, engine.list()[0].model, engine.list()[0].effort], ['default', '', 'low']);
  chats.change('own-1', { effort: 'max' });
  await engine.syncChats(chats.list());
  assert.deepEqual([engine.list()[0].model, engine.list()[0].effort], ['', 'max']);
  engine.shutdown();
});

test('not knowing what the Claude app lists never takes a chat away', async () => {
  const { engine, chats, names } = setup();
  chats.add('a', 'Slip app', { listed: true });
  chats.add('b', 'From a terminal', { listed: false });
  await engine.syncChats(chats.list());
  chats.change('a', { listed: null });
  await engine.syncChats(chats.list());
  assert.deepEqual(names(), ['Slip app', 'From a terminal']);
  engine.shutdown();
});

test('going back to an earlier message in the Claude app keeps the planet and shows the new chat', async () => {
  const { engine, chats, names, texts, events } = setup();
  chats.add('a', 'Slip app');
  await engine.syncChats(chats.list());
  await engine.watch('a');
  engine.rename('a', 'My lists');
  chats.lose('a'); // the list leaves out older copies
  chats.add('b', 'My lists', { before: ['a'] });
  chats.write('b', 'user', 'Another way');
  events.length = 0;
  await engine.syncChats(chats.list());
  assert.deepEqual(names(), ['My lists']);
  assert.equal(events.some((event) => event.type === 'removed'), false);
  assert.deepEqual(events.filter((event) => event.type === 'history'), [{ type: 'history', id: 'a' }]);
  assert.deepEqual(texts('a'), ['Build the slip app', 'Built.', 'Another way']);
  engine.shutdown();

  // The older copy had a planet of its own before this app knew.
  const both = fakeChats();
  both.add('a', 'Slip app');
  both.add('b', 'Slip app');
  const other = setup({ chats: both });
  await other.engine.syncChats(both.list());
  both.lose('a');
  both.change('b', { before: ['a'] });
  await other.engine.syncChats(both.list());
  assert.deepEqual(other.engine.list().map((agent) => agent.id), ['b']);
  other.engine.shutdown();
});

test('changes in the Claude app wait for work in the background, but a chat that goes on there ends it', async () => {
  const { engine, chats, runs, texts } = setup();
  const agent = () => engine.list()[0];
  chats.add('a', 'Slip app', { mode: 'default', listed: true });
  await engine.syncChats(chats.list());
  await engine.watch('a');
  await engine.send('a', 'Serve it');
  runs[0].say({ ...command('b', 'Serve'), session_id: 'a' });
  runs[0].say({ ...ok, session_id: 'a' });
  await tick();

  // Its settings wait until it is done, and so does leaving the map.
  chats.change('a', { mode: 'plan', archived: true });
  await engine.syncChats(chats.list());
  assert.deepEqual([runs[0].closed, agent().mode, agent().activity], [false, 'default', 'Still running: Serve']);
  // Its own rows about it are not news from elsewhere.
  chats.write('a', 'user', [{ type: 'text', text: '<task-notification>b</task-notification>' }], Date.now() + 1);
  await engine.syncChats(chats.list());
  assert.equal(runs[0].closed, false);
  runs[0].say({ ...ended('b'), session_id: 'a' });
  await tick(20);
  chats.change('a', { archived: false });
  await engine.syncChats(chats.list());
  assert.deepEqual([runs[0].closed, agent().mode], [true, 'plan']);

  await engine.send('a', 'Serve it again');
  runs[1].say({ ...command('c', 'Serve'), session_id: 'a' });
  runs[1].say({ ...ok, session_id: 'a' });
  await tick(20);
  chats.write('a', 'user', 'Make it red', Date.now());
  await engine.syncChats(chats.list());
  assert.equal(runs[1].closed, true);
  assert.deepEqual(texts('a').slice(-2), ['Make it red', 'This chat went on in the Claude app, so "Serve" was stopped here.']);
  engine.shutdown();
});
