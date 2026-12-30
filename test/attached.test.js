// Files and folders that go along with a message.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Attached, onlyReads, placesOf, splitFiles, withFiles } from '../src/main/attached.js';
import { Engine } from '../src/main/engine.js';
import { itemsFromRows } from '../src/main/history.js';
import { Saves } from '../src/main/saves.js';
import { aboutFile, kindOf, sizeWord } from '../src/renderer/file-kinds.js';
import { fakeClaude, tick } from './fakes.js';

const temp = () => realpathSync.native(mkdtempSync(path.join(tmpdir(), 'eh-files-')));
const file = (where, extra) => ({ id: 'x', path: where, name: path.win32.basename(where), folder: false, size: 10, ...extra });

function setup({ dir = temp(), ...rest } = {}) {
  const claude = fakeClaude();
  const trashed = [];
  const attached = new Attached(path.join(dir, 'files'), rest);
  const disk = { isOwn: async () => false, count: async () => 0, claudeFiles: async () => [], trash: async (item) => void trashed.push(item) };
  const engine = new Engine({ query: claude.query, saves: new Saves(path.join(dir, 'agents')), makeFolder: async () => dir, disk, attached, closingTime: 1 });
  const put = (name, words = 'hello') => {
    const at = path.join(dir, 'desk', name);
    mkdirSync(path.dirname(at), { recursive: true });
    writeFileSync(at, words);
    return at;
  };
  return { ...claude, engine, attached, dir, trashed, put };
}

// ---- In the message ----

test('the list of files comes after the words, and is taken apart again', () => {
  const files = [file('C:\\a b\\Zażółć (1).txt'), file('D:\\work\\site', { folder: true, size: undefined }), file('\\\\nas\\share\\x.pdf')];
  const message = withFiles('Look at these\n\nplease', files);
  assert.equal(message, 'Look at these\n\nplease\n\nAttached files:\n@"C:\\a b\\Zażółć (1).txt"\n@"D:\\work\\site\\"\n@"\\\\nas\\share\\x.pdf"');
  const back = splitFiles(message);
  assert.equal(back.text, 'Look at these\n\nplease');
  assert.deepEqual(back.files.map((one) => [one.path, one.name, one.folder, one.size]), [
    ['C:\\a b\\Zażółć (1).txt', 'Zażółć (1).txt', false, undefined], ['D:\\work\\site', 'site', true, undefined], ['\\\\nas\\share\\x.pdf', 'x.pdf', false, undefined],
  ]);
  assert.equal(withFiles('Just words', []), 'Just words');
  assert.deepEqual(splitFiles(withFiles('', [file('C:\\a.txt')])).text, '');
  assert.deepEqual(splitFiles(withFiles('', [file('D:\\', { folder: true })])).files.map((one) => [one.path, one.name]), [['D:\\', 'D:\\']]);
});

test('only what is small is read right away', () => {
  const marks = (...files) => withFiles('', files).split('\n').slice(1).map((line) => line[0]).join('');
  assert.equal(marks(file('C:\\a.txt', { size: 60_000 }), file('C:\\b.log', { size: 5_000_000 }), file('C:\\c.txt', { size: 30_000 }), file('C:\\d.txt', { size: 30_000 })), '@"@"');
  assert.equal(marks(file('C:\\notes #2.md')), '"'); // Claude Code would look for "notes "
  const { files } = splitFiles(withFiles('x', [file('C:\\b.log', { size: 5_000_000 }), file('C:\\notes #2.md')]));
  assert.deepEqual(files.map((one) => one.name), ['b.log', 'notes #2.md']);
});

test('what a person wrote stays as it is', () => {
  for (const words of ['Look at @"C:\\a.txt" please', 'Attached files: none', 'Attached files:\n"notes.txt"', 'Attached files:\n@"C:\\a.txt"\nand more', 'x\nAttached files:\n@"C:\\a.txt"', '@"C:\\a.txt"', '']) {
    assert.deepEqual(splitFiles(words), { text: words, files: [] }, words);
  }
});

test('a chat from Claude Code’s own files shows them again, but not when another chat sent them', () => {
  const row = (content, more) => ({ type: 'user', uuid: 'u', message: { content }, ...more });
  const message = withFiles('Sum this up', [file('C:\\a\\report.pdf')]);
  const [item] = itemsFromRows([row(message)]);
  assert.deepEqual([item.text, item.files.map((one) => one.path)], ['Sum this up', ['C:\\a\\report.pdf']]);
  const [asBlocks] = itemsFromRows([row([{ type: 'image' }, { type: 'text', text: message }])]);
  assert.deepEqual([asBlocks.text, asBlocks.files.length], ['[Picture]\n\nSum this up', 1]);
  const [command] = itemsFromRows([row(`<command-name>/pdf</command-name>\n<command-args>${message}</command-args>`)]);
  assert.deepEqual([command.text, command.files.length], ['/pdf Sum this up', 1]);
  const [only] = itemsFromRows([row(withFiles('', [file('C:\\a.txt')]))]);
  assert.deepEqual([only.text, only.files.length], ['', 1]);
  const [peer] = itemsFromRows([row(message, { origin: { kind: 'peer', body: message } })]);
  assert.equal(peer.files, undefined);
});

// ---- Where they are ----

test('a file or folder on this PC is used where it is, and only a real one', async () => {
  const { attached, dir, put } = setup();
  const at = put('Zażółć – 1.txt', 'żółw');
  const one = await attached.add('a', { path: at, name: 'the page says so.exe' });
  assert.deepEqual([one.path, one.name, one.folder, one.size], [at, 'Zażółć – 1.txt', false, 7]);
  assert.equal((await attached.add('a', { path: at.toUpperCase() })).id, one.id);
  const folder = await attached.add('a', { path: path.dirname(at) });
  assert.deepEqual([folder.name, folder.folder, 'size' in folder], ['desk', true, false]);
  for (const bad of [path.join(dir, 'gone.txt'), 'desk\\x.txt', '..']) await assert.rejects(attached.add('a', { path: bad }), /not there any more/, bad);
  await assert.rejects(attached.add('a', { name: 'x' }), /no place/);
  assert.deepEqual(attached.owners(), []);
});

test('one without a place is kept as a copy that Windows does not trust, and so is one in the temporary folder', async () => {
  const dir = temp();
  const passing = path.join(dir, 'temp');
  const { attached, put } = setup({ dir, temp: passing });
  const data = new TextEncoder().encode('from a web page').buffer;
  const one = await attached.add('agent-1', { name: 'C:\\..\\re:port?.pdf', data });
  assert.equal(readFileSync(one.path, 'utf8'), 'from a web page');
  assert.equal(path.dirname(path.dirname(one.path)), path.join(dir, 'files', 'agent-1'));
  assert.deepEqual([one.name, one.size], ['re_port_.pdf', 15]);
  if (process.platform === 'win32') assert.match(readFileSync(`${one.path}:Zone.Identifier`, 'utf8'), /ZoneId=3/);
  assert.equal((await attached.add('agent-1', { name: 're_port_.pdf', data })).id, one.id);
  for (const [name, safe] of [['..', 'file'], ['', 'file'], ['nul.txt', '_nul.txt'], ['a. . ', 'a'], ['x/y\\z.txt', 'z.txt'], [`${'long'.repeat(60)}.docx`, `${'long'.repeat(20)}.docx`]]) {
    assert.equal((await attached.add('agent-1', { name, data })).name, safe, name);
  }

  mkdirSync(passing, { recursive: true });
  writeFileSync(path.join(passing, 'mail.pdf'), 'attachment');
  const mail = await attached.add('agent-1', { path: path.join(passing, 'mail.pdf') });
  assert.deepEqual([mail.name, path.dirname(path.dirname(mail.path))], ['mail.pdf', path.join(dir, 'files', 'agent-1')]);
  await attached.drop('agent-1', mail);
  assert.ok(!existsSync(mail.path) && existsSync(one.path));
  const own = await attached.add('agent-1', { path: put('own.txt') });
  await attached.drop('agent-1', own);
  assert.ok(existsSync(own.path));
  await assert.rejects(attached.add('../x', { name: 'a', data }), /not a chat/);
});

// ---- In a chat ----

test('files go to Claude with the words, also while it works, and stay with the message', async () => {
  const { engine, runs, dir, put } = setup();
  const { id } = await engine.create({ name: 'Essay' });
  const one = await engine.addFile(id, { path: put('one.txt') });
  const two = await engine.addFile(id, { path: put('two.docx') });
  await engine.send(id, 'What is this?', [], [one.id, two.id]);
  await engine.send(id, '', [], [two.id]);
  await tick();
  assert.deepEqual(runs[0].received, [`What is this?\n\nAttached files:\n@"${one.path}"\n@"${two.path}"`, `Attached files:\n@"${two.path}"`]);
  assert.deepEqual(engine.transcript(id).map((item) => [item.text, item.files]), [['What is this?', [one, two]], ['', [two]]]);
  engine.shutdown();
  const later = setup({ dir });
  assert.deepEqual(later.engine.transcript(id)[0].files, [one, two]);
  later.engine.shutdown();
});

test('only what was added in this chat can be sent', async () => {
  const { engine, put, runs } = setup();
  const { id } = await engine.create({ name: 'Essay' });
  const { id: other } = await engine.create({ name: 'Other' });
  const { id: one } = await engine.addFile(other, { path: put('one.txt') });
  for (const bad of [one, put('two.txt'), '']) await assert.rejects(engine.send(id, 'Look', [], [bad]), /not there any more/);
  assert.throws(() => engine.saveDraft(id, { text: '', files: [one] }), /not there any more/);
  assert.equal(runs.length, 0);
  engine.shutdown();
});

test('files that were not sent survive a restart, and one that is gone stops the message', async () => {
  const first = setup();
  const { id } = await first.engine.create({ name: 'Essay' });
  const at = first.put('one.txt');
  const one = await first.engine.addFile(id, { path: at });
  const copy = await first.engine.addFile(id, { name: 'two.txt', data: new Uint8Array([1]).buffer });
  first.engine.saveDraft(id, { text: '', files: [one.id, copy.id] });
  first.engine.shutdown();

  const { engine, runs } = setup({ dir: first.dir });
  assert.deepEqual(engine.draft(id), { text: '', pictures: [], files: [one, copy] });
  renameSync(at, `${at}.old`);
  await assert.rejects(engine.send(id, 'Look', [], [one.id, copy.id]), /^Error: one\.txt is not there any more\. Remove it or put it back\.$/);
  assert.deepEqual([runs.length, engine.draft(id).files.length, engine.transcript(id).length], [0, 2, 0]);
  await engine.removeFile(id, one.id);
  assert.ok(existsSync(`${at}.old`) && existsSync(copy.path));
  await engine.send(id, 'Look', [], [copy.id]);
  assert.deepEqual(engine.draft(id), { text: '', pictures: [], files: [] });
  await engine.removeFile(id, copy.id); // the message above still shows it
  assert.ok(existsSync(copy.path));
  engine.shutdown();
});

test('copies go with their chat, and your own files stay', async () => {
  const { engine, dir, trashed, put } = setup();
  const { id } = await engine.create({ name: 'Essay' });
  await engine.addFile(id, { path: put('one.txt') });
  await engine.addFile(id, { name: 'two.txt', data: new Uint8Array([1]).buffer });
  await engine.remove(id);
  assert.deepEqual(trashed, [path.join(dir, 'files', id)]);
  mkdirSync(path.join(dir, 'files', 'lost'));
  const { id: stays } = await engine.create({ name: 'Stays' });
  await engine.addFile(stays, { name: 'two.txt', data: new Uint8Array([1]).buffer });
  engine.shutdown();
  const later = setup({ dir });
  await tick(50);
  assert.deepEqual(later.trashed.sort(), [path.join(dir, 'files', id), path.join(dir, 'files', 'lost')].sort());
  later.engine.shutdown();
});

// ---- Reading them ----

test('Claude reads what was handed over without asking, in that chat only, and does nothing else with it', async () => {
  const { engine, runs, put, dir } = setup();
  const { id } = await engine.create({ name: 'Essay' });
  const { id: other } = await engine.create({ name: 'Other', prompt: 'Hello' });
  const at = put('one.txt');
  put('site\\index.html');
  const secret = put('secret.txt');
  const one = await engine.addFile(id, { path: at });
  const site = await engine.addFile(id, { path: path.join(dir, 'desk', 'site') });
  const next = put('next.txt');
  await engine.addFile(id, { path: next }); // but not sent
  await engine.send(id, 'Look', [], [one.id, site.id]);
  await tick();
  const [others, mine] = runs;
  const read = { file_path: at.toUpperCase().replaceAll('\\', '/') };
  assert.deepEqual(await mine.ask('Read', read), { behavior: 'allow', updatedInput: read });
  assert.equal((await mine.ask('Grep', { pattern: 'x', path: site.path })).behavior, 'allow');
  assert.equal(engine.list().find((agent) => agent.id === id).pendingCount, 0);
  const asks = async (run, agentId, tool, input) => {
    const answer = run.ask(tool, input);
    await tick();
    const { pending } = engine.list().find((agent) => agent.id === agentId);
    assert.ok(pending, `${tool} ${JSON.stringify(input)}`);
    engine.respond(agentId, pending.id, { allow: false });
    assert.equal((await answer).behavior, 'deny');
  };
  await asks(mine, id, 'Read', { file_path: secret });
  await asks(mine, id, 'Read', { file_path: next });
  await asks(mine, id, 'Edit', { file_path: at, old_string: 'a', new_string: 'b' });
  await asks(mine, id, 'Write', { file_path: path.join(site.path, 'x.html'), content: '' });
  await asks(mine, id, 'Bash', { command: `cat "${at}"` });
  await asks(others, other, 'Read', { file_path: at });
  engine.shutdown();
  const later = setup({ dir });
  await later.engine.send(id, 'Go on');
  await tick();
  assert.equal((await later.runs[0].ask('Read', { file_path: at })).behavior, 'allow');
  later.engine.shutdown();
});

test('nothing leads out of what was handed over', () => {
  const dir = temp();
  const make = (name) => {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), 'x');
    return path.join(dir, name);
  };
  const site = path.dirname(make('site\\index.html'));
  const secret = make('private\\secret.txt');
  make('site-old\\index.html');
  const note = make('note.txt');
  symlinkSync(path.dirname(secret), path.join(site, 'link'), 'junction');
  const places = placesOf([{ path: site }, { path: note }]);
  const allowed = (tool, input) => onlyReads(tool, input, places);
  for (const [tool, input] of [
    ['Read', { file_path: note }], ['Read', { file_path: path.join(site, 'index.html') }], ['Read', { file_path: `${site}\\..\\note.txt` }],
    ['Grep', { pattern: 'x', path: site }], ['Glob', { pattern: '**/*.{html,css}', path: site }], ['Glob', { pattern: '*', path: `${site}\\` }],
  ]) assert.equal(allowed(tool, input), true, `${tool} ${JSON.stringify(input)}`);
  for (const [tool, input] of [
    ['Read', { file_path: secret }], ['Read', { file_path: `${site}\\..\\private\\secret.txt` }], ['Read', { file_path: path.join(site, 'link', 'secret.txt') }],
    ['Read', { file_path: path.join(dir, 'site-old', 'index.html') }], ['Read', { file_path: 'note.txt' }], ['Read', { file_path: path.join(site, 'gone.html') }], ['Read', {}], ['Read', { file_path: 7 }],
    ['Read', { file_path: '\\\\server\\share\\x' }], ['Grep', { pattern: 'x' }], ['Grep', { pattern: 'x', path: dir }], ['Grep', { pattern: 'x', path: path.join(site, 'link') }],
    ['Glob', { pattern: '../private/*', path: site }], ['Glob', { pattern: 'C:/Users/**', path: site }], ['Glob', { pattern: '/Users/**', path: site }], ['Glob', { pattern: '*' }],
    ['Edit', { file_path: note }], ['Write', { file_path: note }], ['NotebookEdit', { notebook_path: note }], ['Bash', { command: `cat ${note}`, file_path: note }], ['toString', { path: note }],
  ]) assert.equal(allowed(tool, input), false, `${tool} ${JSON.stringify(input)}`);
  // Something else was put in its place since.
  rmSync(site, { recursive: true });
  symlinkSync(path.dirname(secret), site, 'junction');
  assert.equal(allowed('Read', { file_path: path.join(site, 'secret.txt') }), false);
  assert.equal(onlyReads('Read', { file_path: note }, []), false);
});

test('a file is told by its name', () => {
  const kind = (name, folder = false) => kindOf({ name, folder }).word;
  assert.deepEqual(['report.PDF', 'essay.docx', 'a.tar.gz', 'app.test.js', 'x.luau2', 'LICENSE', '.gitignore', 'what is this.', 'constructor.toString'].map((name) => kind(name)), [
    'PDF', 'Word', 'Archive', 'Code', 'LUAU2 file', 'File', 'File', 'File', 'TOSTRING file',
  ]);
  assert.equal(kind('photos.zip', true), 'Folder');
  assert.deepEqual([0, 1, 999, 1000, 14_400, 999_600, 1_240_000, 10_000_000, 3e9].map(sizeWord), ['0 bytes', '1 byte', '999 bytes', '1 KB', '14 KB', '1 MB', '1.2 MB', '10 MB', '3 GB']);
  assert.equal(aboutFile({ name: 'a.pdf', folder: false, size: 2_000_000 }), 'PDF, 2 MB');
  assert.equal(aboutFile({ name: 'a', folder: true }), 'Folder');
});
