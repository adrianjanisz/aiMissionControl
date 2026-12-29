// The "/" commands: which ones are offered, finding one, and what becomes of their answers.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { answerOf, firstSentence, toCommands, whyNot } from '../src/main/commands.js';
import { Engine } from '../src/main/engine.js';
import { nameFromPrompt } from '../src/main/naming.js';
import { Saves } from '../src/main/saves.js';
import { findCommands } from '../src/renderer/ui/commands.js';
import { fakeClaude, ok, says, tick } from './fakes.js';

const row = (name, description = '', more = {}) => ({ name, description, argumentHint: '', ...more });
const builtin = (name, description = '', more = {}) => row(name, description, { builtin: true, ...more });

function setup({ dir = mkdtempSync(path.join(tmpdir(), 'eh-test-')), chats, ...rest } = {}) {
  const claude = fakeClaude();
  const cwd = path.join(dir, 'work');
  mkdirSync(cwd, { recursive: true });
  const engine = new Engine({ query: claude.query, saves: new Saves(dir), makeFolder: async () => cwd, closingTime: 5, ...(chats && { chats }), ...rest });
  const texts = (id) => engine.transcript(id).map((item) => `${item.kind}: ${item.text}`);
  return { ...claude, engine, cwd, dir, texts };
}

/** What Claude Code says when a command answers by itself. */
const local = (text, outcome) => ({
  ...says('local', { type: 'text', text }),
  local_command_source: `<local-command-stdout>${text}</local-command-stdout>`,
  ...(outcome && { local_command_outcome: { kind: outcome } }),
});
const cleared = { type: 'conversation_reset', trigger: 'clear', new_conversation_id: 'x' };

test('commands that cannot work here are left out, unless they are the user\'s own', () => {
  const list = toCommands([
    builtin('compact', 'Free up context by summarizing the conversation so far', { argumentHint: '<instructions>' }),
    builtin('model', 'Set the AI model'), builtin('focus'), builtin('old', '(removed) Use /new'), builtin('__inner'),
    row('model', 'Draw a 3D model. Then print it.'), row('pdf', 'Read PDFs', { aliases: ['paper', 3] }), row('two words'), row(''), null,
  ]);
  assert.deepEqual(list, [
    { name: 'compact', description: 'Shorten what Claude remembers of this chat, to make room', hint: '<instructions>', aliases: [] },
    { name: 'model', description: 'Draw a 3D model', hint: '', aliases: [] },
    { name: 'pdf', description: 'Read PDFs', hint: '', aliases: ['paper'] },
  ]);
  for (const odd of [undefined, null, 'none', {}]) assert.deepEqual(toCommands(odd), []);
});

test('a long description is cut to what a person needs', () => {
  assert.equal(firstSentence('Use this skill when the user wants to make  charts.\nTRIGGER when: always'), 'Make charts');
  assert.equal(firstSentence('Work with files, e.g. notes.txt, v2.1 or later! More'), 'Work with files, e.g. notes.txt, v2.1 or later');
  assert.ok(firstSentence('word '.repeat(200)).length <= 141);
  assert.equal(firstSentence(undefined), '');
});

test('typing finds the best match first', () => {
  const list = toCommands([row('clear', 'Start over', { aliases: ['reset', 'new'] }), row('context', 'Show the room that is used'), row('code-review', 'Look for bugs'),
    row('security-review', 'Look for holes'), row('recap', 'Sum up'), row('review', 'Read a change'), row('usage', 'What a new plan used')]);
  const names = (typed) => findCommands(list, typed).map((command) => command.name);
  assert.equal(names('').length, 7);
  assert.deepEqual(names('review'), ['review', 'code-review', 'security-review']);
  assert.deepEqual(names('RE'), ['recap', 'review', 'clear', 'code-review', 'security-review']);
  assert.deepEqual(names('new'), ['clear', 'usage']);
  assert.deepEqual(names('bugs'), ['code-review']);
  assert.deepEqual(names('zzz'), []);
});

test('answers can be read, line by line', () => {
  assert.deepEqual(answerOf('Session\n  Cost:  $1\n  Time:  2s\nWeek\nDone'), { kind: 'assistant', streaming: false, text: 'Session  \n- Cost:  $1\n- Time:  2s\n\nWeek  \nDone  ' });
  assert.equal(answerOf('\u001b[1m## Context\u001b[22m\n\n| a | b |\n|---|---|\n    x').text, '## Context\n\n| a | b |\n|---|---|\n    x');
  assert.deepEqual(answerOf('Error: No messages to compact', 'failed'), { kind: 'notice', tone: 'error', text: 'No messages to compact' });
  assert.deepEqual(answerOf("/help isn't available in this environment.", 'unavailable_headless'),
    { kind: 'notice', tone: 'info', text: '/help does not work in this app. Type / to see what does.' });
});

test('what the panel has a control for is not sent past it', async () => {
  const { engine, runs } = setup();
  for (const text of ['/model haiku', '/MODEL', '/effort low', '/rename Bob']) assert.notEqual(whyNot(text), '', text);
  for (const text of ['/models', '/compact', 'use /model', '/constructor', '/', '']) assert.equal(whyNot(text), '', text);
  await assert.rejects(engine.create({ prompt: '/model haiku' }), /under the message box/);
  assert.deepEqual(engine.list(), []);
  const { id } = await engine.create({ name: 'A' });
  await assert.rejects(engine.send(id, '/effort low'), /under the message box/);
  assert.deepEqual([engine.transcript(id), runs.length], [[], 0]);
  engine.shutdown();
});

test('a chat is not named after a command', () => {
  assert.equal(nameFromPrompt('/compact'), '');
  assert.equal(nameFromPrompt('/pdf merge the two reports'), 'Merge the two reports');
  assert.equal(nameFromPrompt('/etc/hosts looks wrong'), '/etc/hosts looks wrong');
});

test('the list comes from the chat that runs, or is asked for once per folder', async () => {
  const { engine, runs, cwd } = setup({ options: { env: { A: '1' } } });
  const { id } = await engine.create({ name: 'A' });
  assert.deepEqual(await Promise.all([engine.commands(id), engine.commands(id)]), [[], []]);
  assert.equal(runs.length, 1);
  assert.deepEqual([runs[0].options.cwd, runs[0].options.settingSources, runs[0].options.env, runs[0].received, runs[0].closed],
    [cwd, ['user', 'project', 'local'], { A: '1' }, [], true]);

  await engine.send(id, 'Go');
  runs[1].commands = [row('deploy', 'Put it online')];
  assert.deepEqual((await engine.commands(id)).map((command) => command.name), ['deploy']);
  runs[1].say({ type: 'system', subtype: 'commands_changed', commands: [row('deploy'), row('test')] });
  runs[1].say(ok);
  await tick();
  runs[1].die();
  await tick();
  assert.deepEqual((await engine.commands(id)).map((command) => command.name), ['deploy', 'test']); // remembered
  assert.equal(runs.length, 2);
  engine.shutdown();
});

test('a list that could not be loaded is asked for again', async () => {
  const claude = fakeClaude();
  let broken = true;
  const query = (what) => Object.assign(claude.query(what), broken && { supportedCommands: async () => { throw new Error('no'); } });
  const { engine } = setup({ query });
  const { id } = await engine.create({ name: 'A' });
  await assert.rejects(engine.commands(id), /no/);
  broken = false;
  assert.deepEqual(await engine.commands(id), []);
  await assert.rejects(engine.commands('gone'));
  engine.shutdown();
});

test('answers show up in the chat and the turn ends', async () => {
  const { engine, runs, texts } = setup();
  const { id } = await engine.create({ name: 'A', prompt: '/usage' });
  runs[0].say(local('You have used 5%'));
  runs[0].say(ok);
  await tick();
  assert.equal(engine.list()[0].status, 'done');
  runs[0].say(local("/help isn't available in this environment.", 'unavailable_headless'));
  runs[0].say(local('Error: No messages to compact', 'failed'));
  runs[0].say({ type: 'system', subtype: 'local_command_output', content: 'Later' });
  runs[0].say({ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'auto' } });
  runs[0].say({ type: 'system', subtype: 'informational', level: 'info', content: 'detail' });
  runs[0].say({ type: 'system', subtype: 'informational', level: 'warning', content: 'Careful' });
  runs[0].say({ type: 'system', subtype: 'notification', text: 'ctrl+o to see' });
  await tick();
  assert.deepEqual(texts(id), ['user: /usage', 'assistant: You have used 5%  ', 'notice: /help does not work in this app. Type / to see what does.', 'notice: No messages to compact',
    'assistant: Later  ', 'notice: Claude shortened what it remembers of this chat, to make room.', 'notice: Careful']);
  engine.shutdown();
});

test('after /clear the chat goes on here, and all of it can still be deleted', async () => {
  const { engine, runs, texts, dir } = setup();
  const { id } = await engine.create({ name: 'A', prompt: 'Go' });
  runs[0].say({ ...ok, session_id: 'old' });
  await engine.send(id, '/clear');
  runs[0].say({ ...cleared, session_id: 'old' });
  runs[0].say({ type: 'system', subtype: 'init', session_id: 'new' });
  runs[0].say({ ...ok, session_id: 'new' });
  await tick();
  assert.equal(texts(id).at(-1), 'notice: Claude starts over from here. It no longer knows what was said above.');
  assert.equal(engine.list()[0].status, 'done');
  engine.shutdown();
  const [saved] = new Saves(dir).loadAgents();
  assert.deepEqual([saved.sessionId, saved.sessions], ['new', ['old', 'new']]);
});

test('after /clear in a chat from the Claude app, the two go their own ways', async () => {
  const doing = {};
  const shown = [];
  const list = [];
  const chats = {
    open: async () => new Map(Object.entries(doing)),
    changedAt: async () => 1,
    read: async () => [{ type: 'user', uuid: 'u1', message: { content: 'Build it' }, parent_tool_use_id: null, timestamp: new Date(1000).toISOString() }],
    rename: async () => {},
    handOver: async (session) => void shown.push(session),
  };
  const { cwd, ...first } = setup({ chats });
  const chat = (id, more = {}) => ({ id, title: 'Slip app', cwd, mode: '', model: '', effort: '', createdAt: 1, updatedAt: 1, archived: false, byPerson: true, listed: true, before: [], ...more });
  list.push(chat('a'));
  await first.engine.syncChats(list);
  await first.engine.watch('a');
  await first.engine.send('a', '/clear');
  first.runs[0].say({ ...cleared, session_id: 'a' });
  first.runs[0].say({ type: 'system', subtype: 'init', session_id: 'new' });
  first.runs[0].say({ ...ok, session_id: 'new' });
  await tick();
  assert.match(first.texts('a').at(-1), /starts over from here.*The Claude app keeps the old chat/);
  first.engine.shutdown();

  // Later: the old chat went on in the Claude app, first as itself and then as a new one, and was then deleted there.
  const forgotten = [];
  const disk = { isOwn: async () => false, claudeFiles: async (sessions) => { forgotten.push(...sessions); return []; }, trash: async () => {} };
  const again = setup({ chats, dir: first.dir, disk });
  assert.deepEqual(again.texts('a').slice(0, 2), ['user: Build it', 'user: /clear']); // kept here now
  await again.engine.syncChats([chat('a', { updatedAt: 9, title: 'Renamed there' }), chat('b', { before: ['a'], title: 'Went on there' }), chat('new', { listed: null, updatedAt: 9 })]);
  assert.deepEqual(again.engine.list().map((agent) => agent.name).sort(), ['Slip app', 'Went on there']);
  await again.engine.syncChats([]);
  assert.deepEqual(again.engine.list().map((agent) => agent.name), ['Slip app']);

  assert.equal((await again.engine.removal('a')).claude, true);
  doing.a = 'busy';
  await assert.rejects(again.engine.remove('a'), /still working on it in the Claude app/);
  delete doing.a;
  await again.engine.openInClaude('a');
  assert.deepEqual(shown, ['new']);
  await again.engine.remove('a');
  assert.deepEqual([again.engine.list(), forgotten], [[], ['a', 'new']]);
  again.engine.shutdown();
});
