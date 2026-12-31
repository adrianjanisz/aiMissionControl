// Going back to an earlier message, with and without the files.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Attached, withFiles } from '../src/main/attached.js';
import { Copies } from '../src/main/copies.js';
import { Engine } from '../src/main/engine.js';
import { leftOf, namesOf, placesIn } from '../src/main/rewind.js';
import { Saves } from '../src/main/saves.js';
import { forgotten, noFiles } from '../src/renderer/ui/words.js';
import { fakeClaude, ok, says, start, started, tick } from './fakes.js';

const newFolder = () => mkdtempSync(path.join(tmpdir(), 'eh-back-'));
const texts = (engine, id) => engine.transcript(id).map((item) => item.text ?? item.title);

// ---- What is in Claude's file ----

let clock = 1_000;
const row = (type, uuid, content, extra = {}) => ({ type, uuid, message: { role: type, content }, parent_tool_use_id: null, timestamp: new Date((clock += 1_000)).toISOString(), ...extra });
const you = (uuid, text, extra) => row('user', uuid, text, extra);
const reply = (uuid, text = 'Done.') => row('assistant', uuid, [{ type: 'text', text }]);
const uses = (uuid, name, input = {}) => row('assistant', uuid, [{ type: 'tool_use', id: `t-${uuid}`, name, input }]);
const result = (uuid, of) => row('user', uuid, [{ type: 'tool_result', tool_use_id: `t-${of}`, content: 'ok' }]);
/** Your messages as this app shows them. */
const shown = (...rows) => rows.map(({ uuid, message, timestamp }) => ({ id: uuid, kind: 'user', text: message.content, at: Date.parse(timestamp) }));

test('Claude can go back to a message that began a turn', () => {
  const one = you('u1', 'One');
  const two = you('u2', 'Two');
  const rows = [one, uses('a1', 'Edit'), result('r1', 'a1'), reply('a2'), two, reply('a3')];
  assert.deepEqual(placesIn(rows, shown(one, two)), [
    { id: 'u1', ids: ['u1'], row: 'u1', before: '', keepers: ['u1'], edits: true },
    { id: 'u2', ids: ['u2'], row: 'u2', before: 'a2', keepers: ['u2'], edits: false },
  ]);
});

test('it cannot go back to one that was read in the middle of a turn, or to one right after a summary', () => {
  const [sum, kept, first, mid, more, next] = [you('s', 'Summary', { isCompactSummary: true }), you('u0', 'Kept'), you('u1', 'One'), you('u2', 'Oh and this'), you('u3', 'And that'), you('u4', 'Next')];
  const rows = [sum, kept, reply('a0'), first, uses('a1', 'Read'), result('r1', 'a1'), mid, more, reply('a2'), next, reply('a3')];
  assert.deepEqual(placesIn(rows, shown(kept, first, mid, more, next)).map((place) => place.id), ['u1', 'u4']);
});

test('commands that make Claude forget are not a place to go back to, but others are', () => {
  const said = (name) => `<command-name>${name}</command-name><command-args></command-args>`;
  const rows = [you('u1', said('/clear')), you('u2', 'Hi'), reply('a1'), you('u3', said('/context')), you('u4', 'Go'), uses('a2', 'Bash'), result('r', 'a2'), reply('a3')];
  const items = [['u1', '/clear'], ['u2', 'Hi'], ['u3', '/context'], ['u4', 'Go']].map(([id, text]) => ({ id, kind: 'user', text, at: 1 }));
  const places = placesIn(rows, items);
  assert.deepEqual(places.map((place) => [place.id, place.before]), [['u2', 'u1'], ['u3', 'a1'], ['u4', 'u3']]);
  assert.deepEqual(places[1].keepers, ['u3', 'u4']); // Claude makes no copies for /context, but nothing changed until Go
});

test('messages from an older version are found by their words and time', () => {
  const rows = [you('u1', 'Same'), reply('a1'), you('u2', 'Same'), reply('a2'), you('u3', 'Not in here'), reply('a3')];
  const at = (n) => Date.parse(rows[n].timestamp) - 20;
  const items = [{ id: 'x', kind: 'user', text: 'Same', at: at(0) }, { id: 'y', kind: 'user', text: 'Same ', at: at(2) }, { id: 'z', kind: 'user', text: 'Something else', at: at(4) }];
  assert.deepEqual(placesIn(rows, items).map((place) => [place.id, place.row]), [['x', 'u1'], ['y', 'u2']]);
});

test('messages that waited and were read as one go back together', () => {
  const rows = [you('u1', 'Talk'), reply('a1'), you('q2', 'Queue one\nQueue two'), reply('a2')];
  const items = [['u1', 'Talk'], ['q1', 'Queue one'], ['q2', 'Queue two']].map(([id, text]) => ({ id, kind: 'user', text, at: 1 }));
  assert.deepEqual(placesIn(rows, items).map((place) => place.ids), [['u1'], ['q1', 'q2']]);
});

test('until the next message Claude’s file still has everything', () => {
  const rows = [you('u1', 'One'), reply('a1'), you('u2', 'Two'), reply('a2')];
  const back = { row: 'u2', before: 'a1', at: clock };
  const ids = (list) => list.map((entry) => entry.uuid);
  const left = leftOf(rows, back);
  assert.deepEqual([ids(left.rows), ids(left.rest), left.went, left.landed], [['u1', 'a1'], ['u2', 'a2'], false, false]);
  const went = leftOf([...rows, you('u3', 'From the Claude app')], back);
  assert.deepEqual([ids(went.rows), ids(went.rest), went.went], [['u1', 'a1', 'u2', 'a2', 'u3'], ['u2', 'a2', 'u3'], true]);
  assert.equal(leftOf([rows[0], rows[1], you('u4', 'Other two')], back).landed, true);
  assert.deepEqual(ids(leftOf(rows, null).rows), ['u1', 'a1', 'u2', 'a2']);
});

// ---- Copies ----

test('copies can be put back, and what was there then is kept as well', async () => {
  const folder = newFolder();
  const copies = new Copies(path.join(folder, 'undone'));
  const [a, b, c] = ['a.txt', 'b.txt', 'c.txt'].map((name) => path.join(folder, name));
  writeFileSync(a, 'mine');
  writeFileSync(b, 'made by Claude');
  writeFileSync(c, 'same');
  const id = await copies.keep('x', [a, b, c]);
  writeFileSync(a, 'old');
  rmSync(b);
  assert.deepEqual(await copies.compare('x', id), { changed: [a, b], left: [c] });
  const now = await copies.put('x', id);
  assert.deepEqual([readFileSync(a, 'utf8'), readFileSync(b, 'utf8')], ['mine', 'made by Claude']);
  assert.ok(!copies.has('x', id));
  await copies.put('x', now);
  assert.deepEqual([readFileSync(a, 'utf8'), existsSync(b)], ['old', false]);
});

test('when one of the files cannot be put back, none is', async () => {
  const folder = newFolder();
  const copies = new Copies(path.join(folder, 'undone'));
  const [a, b] = ['a.txt', 'b.txt'].map((name) => path.join(folder, name));
  writeFileSync(a, 'mine');
  const id = await copies.keep('x', [a, path.join(b, 'inside.txt')]);
  writeFileSync(a, 'old');
  const kept = path.join(folder, 'undone', 'x', id);
  writeFileSync(path.join(kept, 'files.json'), JSON.stringify([{ path: a, copy: '1 a.txt' }, { path: path.join(folder, 'c.txt'), copy: 'gone.txt' }]));
  await assert.rejects(copies.put('x', id), /c\.txt could not be written, so nothing was changed/);
  assert.equal(readFileSync(a, 'utf8'), 'old');
  assert.ok(copies.has('x', id));
  assert.deepEqual(readdirSync(path.join(folder, 'undone', 'x')), [id]);
});

test('old copies go after a month', async () => {
  const folder = newFolder();
  const copies = new Copies(folder);
  writeFileSync(path.join(folder, 'f'), '1');
  const [old, recent] = [await copies.keep('x', [path.join(folder, 'f')]), await copies.keep('x', [path.join(folder, 'f')])];
  const then = Date.now() / 1000 - 31 * 86_400;
  utimesSync(path.join(folder, 'x', old), then, then);
  await copies.trim('x');
  assert.deepEqual([copies.has('x', old), copies.has('x', recent)], [false, true]);
});

test('names are not listed without end', () => {
  assert.equal(namesOf(['C:\\w\\a.txt']), 'a.txt');
  assert.equal(namesOf(['a', 'b', 'c', 'd']), 'a, b, c and d');
  assert.equal(namesOf(['a', 'b', 'c', 'd', 'e']), 'a, b, c and 2 more');
});

// ---- The whole way ----

/** An engine with a stand-in for Claude Code that writes a file like the real one: it leaves the old way with the next message. */
function setup({ dir = newFolder(), cwd = newFolder(), file = { rows: [] }, open = new Map() } = {}) {
  const claude = fakeClaude();
  const trashed = [];
  const chats = {
    open: async () => open,
    read: async () => structuredClone(file.rows),
    changedAt: async () => file.changedAt ?? 1,
    rename: async () => {},
    handOver: async () => {},
  };
  const disk = { isOwn: async () => false, count: async () => 0, claudeFiles: async () => [], trash: async (item) => void trashed.push(item) };
  const copies = new Copies(path.join(dir, 'undone'));
  const attached = new Attached(path.join(dir, 'files'));
  const engine = new Engine({ query: claude.query, saves: new Saves(dir), makeFolder: async () => cwd, chats, disk, copies, attached, closingTime: 0 });
  const events = [];
  engine.on('event', (event) => events.push(structuredClone(event)));

  /** Sends a message and plays Claude's turn. edit: { file: new content }, null to delete. */
  async function turn(id, text, edit, files = []) {
    await engine.send(id, text, [], files.map((file) => file.id));
    await tick();
    const run = claude.runs.at(-1);
    const { resumeSessionAt } = run.options;
    if (resumeSessionAt && run.ids.length === 1) file.rows.splice(file.rows.findIndex((entry) => entry.uuid === resumeSessionAt) + 1);
    if (!run.options.resume && run.ids.length === 1) file.rows = [];
    const stamp = () => ({ timestamp: new Date().toISOString() });
    const uuid = run.ids.at(-1);
    file.rows.push({ ...you(uuid, withFiles(text, files)), ...stamp() });
    run.say(start(`m-${uuid}`));
    if (edit) {
      file.rows.push({ ...uses(`e-${uuid}`, 'Edit'), ...stamp() }, { ...result(`r-${uuid}`, `e-${uuid}`), ...stamp() });
      run.say(says(`m-${uuid}`, { type: 'tool_use', id: `t-e-${uuid}`, name: 'Edit', input: { file_path: path.join(cwd, 'a.txt') } }));
      for (const [name, content] of Object.entries(edit)) writeFileSync(path.join(cwd, name), content);
    }
    file.rows.push({ ...reply(`a-${uuid}`, `Answer to ${text}`), ...stamp() });
    run.say(says(`n-${uuid}`, { type: 'text', text: `Answer to ${text}` }));
    run.say(ok);
    await tick();
    return uuid;
  }
  return { claude, engine, events, file, open, dir, cwd, turn, trashed };
}

const change = (cwd, was) => ({
  rewind: (_id, dryRun) => {
    if (dryRun) return { canRewind: true, filesChanged: Object.keys(was).map((name) => path.join(cwd, name)), insertions: 1, deletions: 2 };
    for (const [name, content] of Object.entries(was)) content === null ? rmSync(path.join(cwd, name)) : writeFileSync(path.join(cwd, name), content);
    return { canRewind: true, skippedLinks: 0 };
  },
});

test('going back takes the message out, and Claude goes on from before it', async () => {
  const { engine, claude, file, turn, events } = setup();
  const { id } = await engine.create({ name: 'Essay' });
  const one = await turn(id, 'One');
  const two = await turn(id, 'Two');
  const three = await turn(id, 'Three');
  assert.deepEqual(await engine.places(id), [one, two, three]);
  assert.deepEqual(await engine.lookBack(id, two), { messages: 2, steps: 0, edits: false, first: false, shared: false, held: false, files: null, unsure: false });
  events.length = 0;
  assert.deepEqual(await engine.goBack(id, two), { text: 'Two', pictures: [], files: [] });
  assert.equal(events.at(-1).type, 'history');
  assert.deepEqual(texts(engine, id), ['One', 'Answer to One', 'You went back to an earlier message. Claude no longer knows what came after it.']);
  assert.ok(claude.runs[0].closed);
  assert.equal(file.rows.length, 6); // Claude's own file still has all of it
  assert.deepEqual(await engine.places(id), [one]);

  await turn(id, 'Other two');
  assert.deepEqual([claude.runs[1].options.resume, claude.runs[1].options.resumeSessionAt], ['session-1', `a-${one}`]);
  assert.deepEqual(file.rows.filter((entry) => entry.type === 'user').map((entry) => entry.message.content), ['One', 'Other two']);
  await turn(id, 'And on');
  assert.equal(claude.runs.length, 2);
  engine.shutdown();
});

test('files that went along come back too, and can be sent again', async () => {
  const { engine, claude, cwd, turn } = setup();
  const { id } = await engine.create({ name: 'Essay' });
  writeFileSync(path.join(cwd, 'notes.txt'), 'words');
  const file = await engine.addFile(id, { path: path.join(cwd, 'notes.txt') });
  await turn(id, 'One');
  const two = await turn(id, 'Two', null, [file]);
  assert.ok((await engine.places(id)).includes(two));
  assert.deepEqual(await engine.goBack(id, two), { text: 'Two', pictures: [], files: [file] });
  engine.saveDraft(id, { text: 'Two again', files: [file.id] });
  await turn(id, 'Two again', null, [file]);
  assert.match(claude.runs.at(-1).received[0], /^Two again\n\nAttached files:\n@"/);
  engine.shutdown();
});

test('Claude does not start early while a chat has gone back, and how full its memory was is forgotten', async () => {
  const { engine, claude, turn } = setup();
  const { id } = await engine.create({ name: 'Essay' });
  await turn(id, 'One');
  claude.runs[0].query.getContextUsage = async () => ({ totalTokens: 10, maxTokens: 100 });
  const two = await turn(id, 'Two');
  assert.equal(engine.list()[0].memory.used, 10);
  await engine.goBack(id, two);
  assert.equal(engine.list()[0].memory, null);
  engine.prepare(id);
  assert.equal(claude.runs.length, 1); // it would know all of it again
  await turn(id, 'Other two');
  assert.ok(claude.runs[1].options.resumeSessionAt);
  engine.prepare(id);
  assert.equal(claude.runs.length, 2);
  engine.shutdown();
});

test('it still knows after a restart that it went back, and only until that is done', async () => {
  const first = setup();
  const { id } = await first.engine.create({ name: 'Essay' });
  const one = await first.turn(id, 'One');
  await first.turn(id, 'Two');
  const three = await first.turn(id, 'Three');
  await first.engine.goBack(id, three);
  first.engine.shutdown();

  const second = setup(first);
  assert.equal(texts(second.engine, id).length, 5);
  const two = (await second.engine.places(id))[1];
  await second.engine.goBack(id, two); // twice in a row, without a message in between
  await second.turn(id, 'Other two');
  assert.equal(second.claude.runs.at(-1).options.resumeSessionAt, `a-${one}`);
  second.engine.shutdown();

  const third = setup(second);
  await third.turn(id, 'Three again');
  assert.equal(third.claude.runs.at(-1).options.resumeSessionAt, undefined);
  third.engine.shutdown();
});

test('when Claude was cut off right after the message was written, that one is not lost', async () => {
  const { engine, claude, file, turn } = setup();
  const { id } = await engine.create({ name: 'Essay' });
  await turn(id, 'One');
  const two = await turn(id, 'Two');
  await engine.goBack(id, two);
  await engine.send(id, 'Other two');
  await tick();
  file.rows.splice(2);
  file.rows.push(you(claude.runs[1].ids[0], 'Other two'));
  claude.runs[1].die(new Error('gone'));
  await tick();
  await engine.send(id, 'Carry on');
  assert.equal(claude.runs[2].options.resumeSessionAt, undefined);
  engine.shutdown();
});

test('the files go back too, and can be put back', async () => {
  const { engine, claude, cwd, turn, dir } = setup();
  const read = (name) => (existsSync(path.join(cwd, name)) ? readFileSync(path.join(cwd, name), 'utf8') : null);
  const { id } = await engine.create({ name: 'Essay' });
  await turn(id, 'One', { 'a.txt': '1' });
  const two = await turn(id, 'Two', { 'a.txt': '2', 'b.txt': 'b' });
  writeFileSync(path.join(cwd, 'a.txt'), 'by hand');
  claude.runs[0].rewind = change(cwd, { 'a.txt': '1', 'b.txt': null }).rewind;
  const look = await engine.lookBack(id, two);
  assert.deepEqual([look.steps, look.files], [1, { names: ['a.txt', 'b.txt'], added: 1, removed: 2, missed: 0 }]);
  assert.equal(read('a.txt'), 'by hand');
  await engine.goBack(id, two, { files: true });
  assert.deepEqual(claude.runs[0].undone, [two]);
  assert.deepEqual([read('a.txt'), read('b.txt')], ['1', null]);
  const notice = engine.transcript(id).at(-1);
  assert.equal(notice.text, 'a.txt and b.txt are as they were before “Two”.');

  await engine.putBack(id, notice.id);
  assert.deepEqual([read('a.txt'), read('b.txt')], ['by hand', 'b']);
  assert.deepEqual([engine.transcript(id).at(-1).text, engine.transcript(id).at(-1).back], ['You put a.txt and b.txt back.', true]);
  await engine.putBack(id, notice.id);
  assert.deepEqual([read('a.txt'), read('b.txt')], ['1', null]);

  // Going back further leaves the way back to those files, also after a restart.
  claude.rewind = change(cwd, {}).rewind;
  await engine.goBack(id, (await engine.places(id))[0]);
  assert.ok(engine.transcript(id).some((item) => item.id === notice.id));
  engine.shutdown();
  const again = setup({ dir, cwd });
  await again.engine.putBack(id, notice.id);
  assert.equal(read('a.txt'), 'by hand');
  rmSync(path.join(dir, 'undone'), { recursive: true });
  await assert.rejects(again.engine.putBack(id, notice.id), /not there any more/);
  again.engine.shutdown();
});

test('without the files, or without copies of them, only the chat goes back', async () => {
  const { engine, claude, cwd, turn } = setup();
  const { id } = await engine.create({ name: 'Essay' });
  await turn(id, 'One');
  const two = await turn(id, 'Two', { 'a.txt': '2' });
  const three = await turn(id, 'Three', { 'a.txt': '3' });
  assert.deepEqual([(await engine.lookBack(id, three)).files, (await engine.lookBack(id, three)).edits], [null, true]);
  claude.runs[0].rewind = () => { throw new Error('broken'); };
  assert.equal((await engine.lookBack(id, three)).unsure, true);
  claude.runs[0].rewind = change(cwd, { 'a.txt': '1' }).rewind;
  await engine.goBack(id, three);
  assert.deepEqual(claude.runs[0].undone, []);
  assert.match(engine.transcript(id).at(-1).text, /The files stay as they are now/);

  // The chat is closed now, so another one is asked. It leaves nothing behind.
  claude.rewind = change(cwd, { 'a.txt': '1' }).rewind;
  await engine.goBack(id, two, { files: true });
  const { options, undone, closed } = claude.runs[1];
  assert.deepEqual([options.resume, options.persistSession, options.settingSources, undone, closed], ['session-1', false, [], [two], true]);
  assert.equal(readFileSync(path.join(cwd, 'a.txt'), 'utf8'), '1');
  engine.shutdown();
});

test('when the files cannot be changed back, nothing happens at all', async () => {
  const { engine, claude, cwd, turn, dir } = setup();
  const { id } = await engine.create({ name: 'Essay' });
  await turn(id, 'One');
  const two = await turn(id, 'Two', { 'a.txt': '2', 'b.txt': 'b' });
  const before = texts(engine, id);
  claude.runs[0].rewind = (_id, dryRun) => {
    if (dryRun) return { canRewind: true, filesChanged: ['a.txt', 'b.txt'].map((name) => path.join(cwd, name)) };
    writeFileSync(path.join(cwd, 'a.txt'), '1');
    throw new Error('cut off');
  };
  await assert.rejects(engine.goBack(id, two, { files: true }), /nothing has changed/);
  assert.deepEqual([readFileSync(path.join(cwd, 'a.txt'), 'utf8'), readFileSync(path.join(cwd, 'b.txt'), 'utf8')], ['2', 'b']);
  assert.deepEqual(texts(engine, id), before);
  assert.deepEqual(readdirSync(path.join(dir, 'undone', id)), []);
  await turn(id, 'Three');
  assert.equal(claude.runs.length, 1);
  engine.shutdown();
});

test('a file that Claude Code leaves alone is not said to be undone', async () => {
  const { engine, claude, cwd, turn, dir } = setup();
  const { id } = await engine.create({ name: 'Essay' });
  await turn(id, 'One');
  const two = await turn(id, 'Two', { 'a.txt': '2' });
  claude.runs[0].rewind = () => ({ canRewind: true, filesChanged: [path.join(cwd, 'a.txt')], skippedLinks: 1 });
  await engine.goBack(id, two, { files: true });
  assert.match(engine.transcript(id).at(-1).text, /a\.txt could not be changed back\.$/);
  assert.deepEqual(readdirSync(path.join(dir, 'undone', id)), []);
  engine.shutdown();
});

test('before the first message there is nothing, so Claude starts a new chat', async () => {
  const { engine, claude, file, turn, trashed, dir } = setup();
  const { id } = await engine.create({ name: 'Essay' });
  const one = await turn(id, 'One');
  await turn(id, 'Two');
  assert.equal((await engine.lookBack(id, one)).first, true);
  await engine.goBack(id, one);
  assert.equal(engine.list()[0].canOpen, false);
  assert.deepEqual(await engine.places(id), []);
  await engine.send(id, 'Another one');
  assert.deepEqual([claude.runs[1].options.resume, claude.runs[1].options.resumeSessionAt], [undefined, undefined]);
  claude.runs[1].say({ ...ok, session_id: 'session-2' });
  await tick();
  engine.shutdown();
  const [saved] = new Saves(dir).loadAgents();
  assert.deepEqual(saved.sessions, ['session-1', 'session-2']); // so deleting takes both along
  assert.ok(file.rows.length && !trashed.length);
});

test('nothing goes back while Claude is at work, or twice at once', async () => {
  const { engine, claude, turn } = setup();
  const { id } = await engine.create({ name: 'Essay' });
  await turn(id, 'One');
  const two = await turn(id, 'Two');
  await engine.send(id, 'Three');
  assert.deepEqual(await engine.places(id), []);
  await assert.rejects(engine.goBack(id, two), /still working/);
  claude.runs[0].say(ok);
  await tick();
  claude.runs[0].say(started('h', 'Look around'));
  await tick();
  assert.deepEqual(await engine.places(id), []);
  await assert.rejects(engine.lookBack(id, two), /"Look around" is still running/);
  claude.runs[0].say({ type: 'system', subtype: 'task_notification', task_id: 'h', tool_use_id: 't-h', status: 'completed', summary: '' });
  claude.runs[0].say(ok);
  await tick();
  await assert.rejects(engine.goBack(id, 'nowhere'), /cannot go back to this message/);
  const going = engine.goBack(id, two);
  const others = [engine.goBack(id, two), engine.send(id, 'Wait'), engine.remove(id)];
  assert.throws(() => engine.hide(id), /being changed back/);
  for (const other of others) await assert.rejects(other, /being changed back/);
  await going;
  engine.shutdown();
});

/** A chat the Claude app has too. */
async function imported() {
  clock = 1_000;
  const file = { rows: [you('u1', 'One'), reply('a1'), you('u2', 'Two'), reply('a2'), you('u3', 'Three'), reply('a3')], changedAt: 1 };
  const parts = setup({ file });
  const chat = { id: 'c', title: 'Slip app', cwd: parts.cwd, mode: '', model: '', effort: '', createdAt: 1, updatedAt: 1, archived: false, byPerson: true, listed: null, before: [] };
  const sync = (changes = {}) => parts.engine.syncChats([{ ...chat, ...changes }]);
  await sync();
  await parts.engine.watch('c');
  return { ...parts, sync };
}

test('a chat of the Claude app goes back here, and is read like that after a restart', async () => {
  const first = await imported();
  assert.deepEqual(await first.engine.goBack('c', 'u2'), { text: 'Two', pictures: [], files: [] });
  assert.match(texts(first.engine, 'c').at(-1), /The Claude app still shows it until you send a message here/);
  await assert.rejects(first.engine.openInClaude('c'), /Send a message first/);
  await first.engine.shutdown();
  const { engine, turn, claude } = setup(first);
  await engine.watch('c');
  assert.deepEqual(texts(engine, 'c'), ['One', 'Done.']);
  await turn('c', 'Other two');
  assert.deepEqual([claude.runs[0].options.resume, claude.runs[0].options.resumeSessionAt], ['c', 'a1']);
  await engine.openInClaude('c');
  engine.shutdown();
});

test('when it goes on in the Claude app after all, Claude knows everything again', async () => {
  const { engine, claude, file, sync } = await imported();
  await engine.goBack('c', 'u2');
  clock = Date.now() + 1_000;
  file.rows.push(you('u4', 'Written there'), reply('a4'));
  file.changedAt = 5;
  await sync({ updatedAt: 5 });
  const said = texts(engine, 'c');
  assert.deepEqual([said[0], ...said.slice(3, -1)], ['One', 'Two', 'Done.', 'Three', 'Done.', 'Written there', 'Done.']);
  assert.match(said.at(-1), /So Claude knows all of it again/);
  await engine.send('c', 'Next');
  assert.equal(claude.runs.at(-1).options.resumeSessionAt, undefined);
  engine.shutdown();
});

test('while the Claude app has the chat open, going back makes this one a chat of its own', async () => {
  const first = await imported();
  assert.equal((await first.engine.lookBack('c', 'u2')).held, false);
  first.open.set('c', 'idle');
  assert.equal((await first.engine.lookBack('c', 'u2')).held, true);
  assert.equal((await first.engine.lookBack('c', 'u1')).held, false); // that starts a new chat anyway
  await first.engine.goBack('c', 'u3');
  assert.match(texts(first.engine, 'c').at(-1), /The Claude app keeps the old chat/);
  assert.deepEqual((await first.engine.places('c')).length, 2); // it can still go back further
  await first.engine.goBack('c', 'u2');
  await first.engine.shutdown();

  // What happens in the old chat from now on is not about this one, not even after a restart.
  first.file.rows.push(you('u4', 'Written there'), reply('a4'));
  first.file.changedAt = 5;
  const { engine, claude } = setup(first);
  const chat = { id: 'c', title: 'Slip app', cwd: first.cwd, mode: '', model: '', effort: '', createdAt: 1, updatedAt: 5, archived: false, byPerson: true, listed: null, before: [] };
  await engine.syncChats([chat, { ...chat, id: 'd', before: ['c'] }]);
  await engine.watch('c');
  assert.deepEqual(engine.list().map((agent) => agent.id), ['c', 'd']); // when you go back over there too, that is another chat
  assert.ok(!texts(engine, 'c').includes('Written there'));
  await engine.send('c', 'Other two');
  const { options } = claude.runs[0];
  assert.deepEqual([options.resume, options.resumeSessionAt, options.forkSession], ['c', 'a1', true]);
  claude.runs[0].say({ type: 'system', subtype: 'init', session_id: 'mine' });
  claude.runs[0].say({ ...start('m1'), session_id: 'mine' });
  claude.runs[0].say({ ...ok, session_id: 'mine' });
  await tick();
  await engine.openInClaude('c'); // the new one, and nothing is in the way of that
  await engine.send('c', 'Three');
  assert.deepEqual([claude.runs.at(-1).options.resume, claude.runs.at(-1).options.resumeSessionAt], ['mine', undefined]);
  engine.shutdown();
});

test('the two also part when the chat was opened in the Claude app after going back', async () => {
  const { engine, claude, open } = await imported();
  await engine.goBack('c', 'u2');
  open.set('c', 'idle');
  await engine.send('c', 'Other two');
  assert.match(texts(engine, 'c').at(-2), /^The Claude app keeps the old chat/);
  assert.equal(claude.runs[0].options.forkSession, true);
  claude.runs[0].say({ ...ok, subtype: 'error_during_execution', is_error: true, session_id: 'nothing', errors: ['No message found with message.uuid of: a1'] });
  claude.runs[0].die();
  await tick();
  await engine.send('c', 'Again'); // that did not work, so it is the same chat as before
  assert.deepEqual([claude.runs.at(-1).options.resume, claude.runs.at(-1).options.forkSession], ['c', undefined]);
  engine.shutdown();
});

test('going back is off when something new was said in the Claude app that you have not seen', async () => {
  const { engine, file } = await imported();
  clock = Date.now();
  file.rows.push(you('u4', 'Written there'));
  file.changedAt = 5;
  await assert.rejects(engine.goBack('c', 'u2'), /Something new was said/);
  assert.equal(texts(engine, 'c').at(-1), 'Written there');
  engine.shutdown();
});

test('going back to the first message leaves the old chat to the Claude app', async () => {
  const { engine, claude, sync, dir } = await imported();
  await engine.goBack('c', 'u1');
  assert.match(texts(engine, 'c').at(-1), /The Claude app keeps the old chat/);
  await sync({ updatedAt: 9 });
  assert.equal(engine.list().length, 1);
  await engine.send('c', 'New one');
  assert.equal(claude.runs[0].options.resume, undefined);
  await engine.shutdown();
  assert.deepEqual(new Saves(dir).loadItems('c').map((item) => item.text).slice(1), ['New one']);
});

test('what is asked first is said in plain words', () => {
  assert.equal(forgotten({ messages: 1, steps: 0 }), 'Claude forgets this message and everything after it. The message goes back into the message box.');
  assert.match(forgotten({ messages: 3, steps: 1, shared: true }), /: 2 more messages and 1 step\..*until you send a message here\.$/);
  assert.match(forgotten({ messages: 1, steps: 4, first: true, shared: true }), /: 4 steps\..*starts over\. The Claude app keeps the old chat\.$/);
  assert.match(forgotten({ messages: 1, steps: 0, shared: true, held: true }), /keeps the old one and the two go separate ways\. You can open this one there again afterwards\.$/);
  assert.match(noFiles({ edits: false }), /has not changed any files/);
  assert.match(noFiles({ edits: true, unsure: true }), /could not be checked/);
  assert.match(noFiles({ edits: true, files: null }), /kept no copies/);
});
