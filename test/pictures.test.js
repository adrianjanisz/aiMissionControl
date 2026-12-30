// Pictures you send, and pictures Claude looked at.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { Engine } from '../src/main/engine.js';
import { resolvePicture } from '../src/main/files.js';
import { itemsFromRows } from '../src/main/history.js';
import { Pictures } from '../src/main/pictures.js';
import { Saves } from '../src/main/saves.js';
import { measure } from '../src/renderer/picture-kinds.js';
import { fakeClaude, ok, says, tick } from './fakes.js';

const temp = () => mkdtempSync(path.join(tmpdir(), 'eh-pictures-'));

/** Enough of a PNG for everything that only looks at the start. `mark` makes it a different one. */
function png(width = 40, height = 30, mark = '') {
  const head = Buffer.alloc(24);
  head.write('\x89PNG\r\n\x1a\n', 'latin1');
  head.write('IHDR', 12, 'latin1');
  head.writeUInt32BE(width, 16);
  head.writeUInt32BE(height, 20);
  return Buffer.concat([head, deflateSync(Buffer.from(`${width}x${height}${mark}`))]);
}

const block = (bytes, type = 'image/png') => ({ type: 'image', source: { type: 'base64', media_type: type, data: bytes.toString('base64') } });
const page = (bytes, name = 'shot.png') => ({ name, data: new Uint8Array(bytes).buffer });

function setup({ dir = temp(), ...rest } = {}) {
  const claude = fakeClaude();
  const trashed = [];
  const pictures = new Pictures(path.join(dir, 'pictures'));
  const disk = { isOwn: async () => false, count: async () => 0, claudeFiles: async () => [], trash: async (item) => void trashed.push(item) };
  const engine = new Engine({ query: claude.query, saves: new Saves(path.join(dir, 'agents')), makeFolder: async () => dir, disk, pictures, closingTime: 1, ...rest });
  const kept = (id) => (existsSync(path.join(dir, 'pictures', id)) ? readdirSync(path.join(dir, 'pictures', id)) : []);
  return { ...claude, engine, pictures, dir, trashed, kept };
}

test('the kind and size of a picture come from its bytes', () => {
  assert.deepEqual(measure(png(1920, 1080)), { kind: 'png', width: 1920, height: 1080 });
  const gif = Buffer.from('GIF89a\x10\x00\x20\x00\x00', 'latin1');
  assert.deepEqual(measure(gif), { kind: 'gif', width: 16, height: 32 });
  // A photo has a block of notes before the one with the size.
  const jpg = Buffer.from('ffd8ffe100080000000000 00ffc0001108 0438 0780 03000000'.replaceAll(' ', ''), 'hex');
  assert.deepEqual(measure(jpg), { kind: 'jpg', width: 1920, height: 1080 });
  const webp = Buffer.alloc(30);
  webp.write('RIFF....WEBPVP8X', 'latin1');
  webp.writeUIntLE(799, 24, 3);
  webp.writeUIntLE(599, 27, 3);
  assert.deepEqual(measure(webp), { kind: 'webp', width: 800, height: 600 });
  for (const bad of ['', 'x', '<svg xmlns="http://www.w3.org/2000/svg"/>', '\x89PNG\r\n\x1a\n', '\xff\xd8\xff', 'RIFF....WEBPnope..............', '%PDF-1.7 and more than enough bytes']) {
    assert.equal(measure(Buffer.from(bad, 'latin1')), null, bad);
  }
  assert.equal(measure(png(0, 10)), null);
});

test('only pictures of a size Claude takes are kept, and the same one once', async () => {
  const { pictures, dir } = setup();
  const first = await pictures.add('a', page(png(40, 30), 'a.png'));
  assert.deepEqual([first.name, first.width, first.height], ['a.png', 40, 30]);
  assert.equal((await pictures.add('a', page(png(40, 30), 'again.png'))).id, first.id);
  assert.deepEqual(readdirSync(path.join(dir, 'pictures', 'a')), [first.id]);
  await assert.rejects(pictures.add('a', page(Buffer.from('<html>'))), /Only PNG, JPEG, GIF and WebP/);
  await assert.rejects(pictures.add('a', page(png(9_000, 30))), /too large/);
  await assert.rejects(pictures.add('a', page(Buffer.concat([png(), Buffer.alloc(4_000_000)]))), /too large/);
});

test('no address leads out of the folder with pictures', async () => {
  const id = `${'0'.repeat(32)}.png`;
  assert.equal(resolvePicture(`/picture/agent-1/${id}`, 'C:\\data'), path.join('C:\\data', 'agent-1', id));
  for (const bad of [`/picture/../${id}`, `/picture/a/../${id}`, `/picture/..%2f..%2fagents/${id}`, `/picture/a%5c..%5cb/${id}`, `/picture/a/b/${id}`,
    `/picture/a\\b/${id}`, `/picture/C:/${id}`, '/picture/a/agents.json', `/picture/a/${'0'.repeat(32)}.html`, `/picture/a/${id}.tmp`, `/picture/a/${id}\n`, `/picture//${id}`, '/picture/a/']) {
    assert.equal(resolvePicture(bad, 'C:\\data'), null, bad);
  }
  const { engine } = setup();
  const agent = await engine.create({ name: 'Essay' });
  await assert.rejects(engine.send(agent.id, 'Look', ['../../agents/agents.json']), /not there any more/);
  assert.deepEqual(engine.transcript(agent.id), []);
  engine.shutdown();
});

test('pictures go to Claude before the words, also while it works, and stay with the message', async () => {
  const { engine, runs, dir } = setup();
  const { id } = await engine.create({ name: 'Essay' });
  const one = await engine.addPicture(id, page(png(40, 30), 'one.png'));
  const two = await engine.addPicture(id, page(png(50, 30), 'two.png'));
  await engine.send(id, 'What is this?', [one.id, two.id]);
  await engine.send(id, '', [two.id]);
  await tick();
  assert.deepEqual(runs[0].received, [
    [block(png(40, 30)), block(png(50, 30)), { type: 'text', text: 'What is this?' }],
    [block(png(50, 30))],
  ]);
  assert.deepEqual(engine.transcript(id).map((item) => [item.text, item.pictures.map((picture) => picture.name)]), [['What is this?', ['one.png', 'two.png']], ['', ['two.png']]]);
  engine.shutdown();
  const later = setup({ dir });
  assert.deepEqual(later.engine.transcript(id)[0].pictures, [one, two]);
  await later.engine.send(id, 'And again', [one.id]); // a chat that resumes
  await tick();
  assert.equal(later.runs[0].received[0][0].type, 'image');
  later.engine.shutdown();
});

test('a chat without a name waits for words to be named after', async () => {
  const { engine } = setup();
  const { id } = await engine.create({});
  const { id: picture } = await engine.addPicture(id, page(png()));
  await engine.send(id, '', [picture]);
  assert.equal(engine.list()[0].name, 'New agent');
  await engine.send(id, 'Fix the header');
  assert.equal(engine.list()[0].name, 'Fix the header');
  engine.shutdown();
});

test('pictures that were not sent survive a restart with their text, and go when they are sent or removed', async () => {
  const first = setup();
  const { id } = await first.engine.create({ name: 'Essay' });
  const one = await first.engine.addPicture(id, page(png(40, 30), 'one.png'));
  const two = await first.engine.addPicture(id, page(png(50, 30), 'two.png'));
  first.engine.saveDraft(id, { text: 'Look', pictures: [one.id, two.id] });
  first.engine.shutdown();

  const { engine, kept } = setup({ dir: first.dir });
  assert.deepEqual(engine.draft(id), { text: 'Look', pictures: [one, two], files: [] });
  await engine.removePicture(id, two.id);
  assert.deepEqual(engine.draft(id).pictures, [one]);
  assert.deepEqual(kept(id), [one.id]);
  await engine.send(id, 'Look', [one.id]);
  assert.deepEqual(engine.draft(id), { text: '', pictures: [], files: [] });
  // Attached again and taken back, but the message above still shows it.
  await engine.addPicture(id, page(png(40, 30)));
  await engine.removePicture(id, one.id);
  assert.deepEqual(kept(id), [one.id]);
  engine.shutdown();
});

test('a picture whose file is gone stops the message, and the draft stays', async () => {
  const { engine, pictures, runs } = setup();
  const { id } = await engine.create({ name: 'Essay' });
  const { id: picture } = await engine.addPicture(id, page(png()));
  engine.saveDraft(id, { text: 'Look', pictures: [picture] });
  await pictures.drop(id, picture);
  await assert.rejects(engine.send(id, 'Look', [picture]), /not there any more/);
  assert.equal(runs.length, 0);
  assert.equal(engine.draft(id).pictures.length, 1);
  engine.shutdown();
});

test('what Claude looks at is shown with the step', async () => {
  const { engine, runs, kept } = setup();
  const { id } = await engine.create({ name: 'Essay', prompt: 'Go' });
  runs[0].say(says('m1', { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'C:\\pics\\cat.png' } }));
  const result = (id, content) => ({ type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: id, content }] } });
  runs[0].say(result('t1', [{ type: 'text', text: 'A cat' }, block(png(60, 20))]));
  runs[0].say(says('m2', { type: 'tool_use', id: 't2', name: 'Read', input: { file_path: 'x' } }));
  runs[0].say(result('t2', [block(Buffer.from('broken')), { type: 'image', source: { type: 'url', url: 'https://example.com/a.png' } }]));
  runs[0].say(ok);
  await tick();
  const [first, second] = engine.transcript(id).filter((item) => item.kind === 'tool');
  assert.deepEqual([first.output, first.pictures.map(({ name, width, height }) => [name, width, height])], ['A cat', [['cat.png', 60, 20]]]);
  assert.deepEqual([second.output, second.pictures], ['[image]\n[image]', undefined]);
  await tick(150);
  assert.deepEqual(kept(id), [first.pictures[0].id]);
  engine.shutdown();
});

test('pictures in a chat from the Claude app are found, kept once, and there as soon as they are asked for', async () => {
  const { pictures, kept } = setup();
  const keep = (image, name) => pictures.keep('a', image, name);
  const rows = [
    { type: 'user', uuid: 'u1', message: { content: [block(png(40, 30)), { type: 'text', text: 'Like this' }] } },
    { type: 'user', uuid: 'u2', message: { content: [block(png(40, 30))] } },
    { type: 'assistant', uuid: 'u3', message: { content: [{ type: 'tool_use', id: 't1', name: 'mcp__browser__shot', input: {} }] } },
    { type: 'user', uuid: 'u4', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: [block(png(80, 80)), { type: 'text', text: '1 tab' }] }] } },
  ];
  const [sent, only, step] = itemsFromRows(rows, { keep });
  assert.deepEqual([sent.text, sent.pictures.length, only.text, only.pictures[0].id], ['Like this', 1, '', sent.pictures[0].id]);
  assert.deepEqual([step.output, step.pictures[0].width, step.pictures[0].name], ['1 tab', 80, '']);
  const file = await pictures.find(`/picture/a/${step.pictures[0].id}`);
  assert.deepEqual(readFileSync(file), png(80, 80));
  assert.equal(kept('a').length, 2);
  // Without a place to keep them it says so in words.
  assert.deepEqual(itemsFromRows(rows).map((item) => item.text ?? item.output), ['[Picture]\n\nLike this', '[Picture]', '[image]\n1 tab']);
});

test('pictures go when their chat goes', async () => {
  const { engine, dir, trashed } = setup();
  const { id } = await engine.create({ name: 'Essay' });
  await engine.addPicture(id, page(png()));
  await engine.remove(id);
  assert.deepEqual(trashed, [path.join(dir, 'pictures', id)]);
  engine.shutdown();
});

test('pictures of chats that are off the map do not pile up', async () => {
  const dir = temp();
  const folder = (id, ...marks) => {
    mkdirSync(path.join(dir, 'pictures', id), { recursive: true });
    return marks.map((mark) => {
      const name = `${mark.repeat(32)}.png`;
      writeFileSync(path.join(dir, 'pictures', id, name), png());
      return name;
    });
  };
  const chat = { cwd: dir, name: 'x', createdAt: 1, updatedAt: 1, sessionId: 's' };
  const [, unsent] = folder('hidden', 'a', 'b');
  folder('shown', 'a');
  folder('own', 'a');
  folder('lost', 'a');
  mkdirSync(path.join(dir, 'agents'), { recursive: true });
  writeFileSync(path.join(dir, 'agents', 'agents.json'), JSON.stringify([
    { ...chat, id: 'hidden', imported: true, hidden: true, draft: { text: '', pictures: [{ id: unsent, name: '' }] } },
    { ...chat, id: 'shown', imported: true },
    { ...chat, id: 'own', hidden: true }, // nobody else has these
  ]));
  const { engine, trashed, kept } = setup({ dir });
  await tick(200);
  assert.deepEqual([kept('hidden'), kept('shown').length, kept('own').length], [[unsent], 1, 1]);
  assert.deepEqual(trashed, [path.join(dir, 'pictures', 'lost')]);
  engine.shutdown();
});
