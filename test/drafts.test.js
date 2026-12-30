// Messages that were written but not sent.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Engine } from '../src/main/engine.js';
import { Saves } from '../src/main/saves.js';
import { fakeClaude, tick } from './fakes.js';

globalThis.window ??= { addEventListener: (_name, run) => (globalThis.leave = run) };
const { createDrafts } = await import('../src/renderer/ui/drafts.js');

function setup({ dir = mkdtempSync(path.join(tmpdir(), 'eh-test-')), ...rest } = {}) {
  const claude = fakeClaude();
  const disk = { isOwn: async () => false, count: async () => 0, claudeFiles: async () => [], trash: async () => {} };
  const engine = new Engine({ query: claude.query, saves: new Saves(dir), makeFolder: async (name) => `C:\\agents\\${name}`, disk, ...rest });
  return { ...claude, engine, dir };
}

test('an unsent message is still there after a restart, also in a hidden chat', async () => {
  const first = setup();
  const { id } = await first.engine.create({ name: 'Essay' });
  first.engine.saveDraft(id, { text: 'Make it lon' });
  first.engine.hide(id);
  first.engine.shutdown();
  const { engine } = setup({ dir: first.dir });
  assert.equal(engine.draft(id).text, 'Make it lon');
  engine.shutdown();
});

test('sending forgets the draft, but not what was written after it', async () => {
  const { engine } = setup();
  const { id } = await engine.create({ name: 'Essay' });
  engine.saveDraft(id, { text: ' Make it longer\n' });
  await engine.send(id, 'Make it longer');
  assert.equal(engine.draft(id).text, '');
  engine.saveDraft(id, { text: 'And shorter' });
  await engine.send(id, 'Something else');
  assert.equal(engine.draft(id).text, 'And shorter');
  engine.shutdown();
});

test('a message that could not be sent stays a draft', async () => {
  const { engine } = setup();
  const { id } = await engine.create({ name: 'Essay' });
  engine.saveDraft(id, { text: 'Wait for me' });
  const gone = engine.remove(id);
  await assert.rejects(engine.send(id, 'Wait for me'), /being deleted/);
  assert.equal(engine.draft(id).text, 'Wait for me');
  await gone;
  engine.shutdown();
});

test('a deleted chat takes its draft along', async () => {
  const { engine, dir } = setup();
  const { id } = await engine.create({ name: 'Essay' });
  engine.saveDraft(id, { text: 'A secret' });
  await engine.remove(id);
  engine.shutdown();
  assert.throws(() => engine.draft(id), /no longer on the map/);
  assert.ok(!readFileSync(path.join(dir, 'agents.json'), 'utf8').includes('secret'));
});

/** The page's side, over a bridge that keeps what it is given. */
function page(saved = {}) {
  const calls = [];
  const loaded = [];
  const bridge = {
    draft: async (id) => ({ text: '', pictures: [], files: [], ...saved[id] }),
    saveDraft: async (id, draft) => { calls.push([id, draft.text]); saved[id] = { text: draft.text, pictures: [], files: [] }; },
  };
  return { drafts: createDrafts({ bridge, onLoad: (id) => loaded.push(id) }), calls, loaded };
}

test('typing before the saved text is there loses neither', async () => {
  const { drafts, loaded, calls } = page({ a: { text: 'Hello ' } });
  const ready = drafts.load('a');
  drafts.set('a', { text: 'w' });
  await ready;
  assert.equal(drafts.get('a').text, 'Hello w');
  assert.deepEqual(loaded, ['a']);
  drafts.forget('a');
  assert.deepEqual(calls, [['a', 'Hello w']]);
  await drafts.load('a'); // it was only hidden
  assert.equal(drafts.get('a').text, 'Hello w');
});

test('closing the page saves what is still waiting, and a message on its way is held on to', async () => {
  const { drafts, calls } = page();
  await drafts.load('a');
  drafts.set('a', { text: 'One' });
  globalThis.leave();
  assert.deepEqual(calls, [['a', 'One']]);
  let arrive;
  const sent = drafts.whileSending('a', () => { drafts.set('a', { text: '' }); return new Promise((done) => (arrive = done)); });
  await tick();
  globalThis.leave();
  assert.equal(calls.length, 1); // the app still has it
  drafts.set('a', { text: 'Two' });
  arrive();
  await sent;
  assert.deepEqual(calls.at(-1), ['a', 'Two']);
});
