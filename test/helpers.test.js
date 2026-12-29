// What a helper has done: kept by the engine, and followed by the page while it is open.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Engine } from '../src/main/engine.js';
import { Saves } from '../src/main/saves.js';
import { createStore } from '../src/renderer/store.js';
import { helperWord, spent } from '../src/renderer/ui/words.js';
import { command, ended, fakeClaude, says, started, tick } from './fakes.js';

/** An agent with one helper, "Check links". of() makes a message out of that helper's own conversation. */
async function setup() {
  const claude = fakeClaude();
  const engine = new Engine({ query: claude.query, saves: new Saves(mkdtempSync(path.join(tmpdir(), 'eh-test-'))), makeFolder: async (name) => `C:\\agents\\${name}` });
  const events = [];
  engine.on('event', (event) => event.type === 'helper' && events.push(event));
  const { id } = await engine.create({ prompt: 'Go' });
  const [run] = claude.runs;
  run.say(started('a', 'Check links', { prompt: 'Check every link' }));
  await tick();
  const of = (message) => ({ ...message, parent_tool_use_id: 't-a', agent_id: 'a', uuid: `u${++of.count}` });
  of.count = 0;
  const helper = () => engine.list()[0].helpers.find((entry) => entry.id === 'a');
  return { engine, run, id, events, of, helper };
}

const result = (id, content, isError = false) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] } });

test('a helper has its own steps and replies, away from the conversation', async () => {
  const { engine, run, id, events, of, helper } = await setup();
  assert.equal(run.options.forwardSubagentText, true);
  run.say(of(says('m1', { type: 'thinking', thinking: 'Hm' }, { type: 'text', text: 'I start with the home page.' })));
  run.say(of(says('m1', { type: 'tool_use', id: 's1', name: 'Read', input: { file_path: 'C:\\agents\\x\\index.html' } })));
  await tick();
  assert.equal(helper().activity, 'Reading index.html');
  run.say(of(result('s1', '212 lines')));
  run.say(of(says('m2', { type: 'tool_use', id: 's2', name: 'Read', input: { file_path: 'about.html' } })));
  await tick();
  const items = await engine.helper(id, 'a');
  assert.deepEqual(items.map(({ kind, by, text, title, status }) => [kind, by ?? '', text ?? title, status ?? '']), [
    ['user', 'Claude', 'Check every link', ''],
    ['assistant', '', 'I start with the home page.', ''],
    ['tool', '', 'Reading index.html', 'ok'],
    ['tool', '', 'Reading about.html', 'running'],
  ]);
  assert.equal(items[2].output, '212 lines');
  assert.deepEqual(events.map(({ helperId, item }) => [helperId, item.id]).slice(1), [['a', 'u1-1'], ['a', 's1'], ['a', 's1'], ['a', 's2']]);
  assert.deepEqual(engine.transcript(id).map((item) => item.kind), ['user']); // none of it is in the conversation

  run.say(ended('a', 'stopped'));
  await tick();
  assert.equal((await engine.helper(id, 'a')).at(-1).status, 'error'); // it will never report back
  await assert.rejects(engine.helper(id, 'nope'), /no longer kept/);
  engine.shutdown();
});

test('only the newest steps of a helper are held', async () => {
  const { engine, run, id, of } = await setup();
  for (let n = 0; n < 230; n++) run.say(of(says(`m${n}`, { type: 'text', text: `Page ${n}` })));
  await tick(30);
  const items = await engine.helper(id, 'a');
  assert.deepEqual([items.length, items[0].text, items.at(-1).text], [200, 'Page 30', 'Page 229']);
  engine.shutdown();
});

test('a command shows its line and what it has printed so far', async () => {
  const { engine, run, id, events, of } = await setup();
  run.say(says('m1', { type: 'tool_use', id: 't-b', name: 'Bash', input: { command: 'npm run dev', description: 'Serve' } }));
  run.say(command('b', 'Serve'));
  run.printed.b = '\u001b[32mready\u001b[0m on 5173\n';
  await tick();
  const [item] = await engine.helper(id, 'b');
  assert.deepEqual([item.title, item.detail, item.status, item.output], ['Serve', 'npm run dev', 'running', 'ready on 5173\n']);

  // A helper can leave one running too.
  run.say(of(says('m2', { type: 'tool_use', id: 't-c', name: 'Bash', input: { command: 'npm run watch' } })));
  run.say(command('c', 'Watch'));
  await tick();
  assert.equal((await engine.helper(id, 'c'))[0].detail, 'npm run watch');

  run.printed.b += 'bye\n';
  run.say(ended('b'));
  await tick();
  const last = events.at(-1);
  assert.deepEqual([last.helperId, last.item.status, last.item.output], ['b', 'ok', 'ready on 5173\nbye\n']);
  engine.shutdown();
});

/** The page's store, over a bridge that only knows this. */
async function page(helpers) {
  let tell;
  const agent = (changes = {}) => ({ id: 'x', name: 'Site', status: 'working', helpers, ...changes });
  const answers = [];
  const bridge = {
    list: async () => [agent(), agent({ id: 'y', helpers: [] })],
    auth: async () => ({ state: 'in' }),
    helper: (id, helperId) => new Promise((done, fail) => answers.push({ id, helperId, done, fail })),
    onEvent: (fn) => (tell = fn),
  };
  const store = createStore(bridge);
  await store.load();
  const changes = [];
  store.subscribe((change) => changes.push(change.type));
  return { store, changes, answers, tell: (event) => tell(event), update: (more) => tell({ type: 'agent', agent: agent(more) }) };
}

const links = { id: 'a', name: 'Check links', kind: 'helper', status: 'working', activity: '', startedAt: 0 };
const step = (id, extra) => ({ id, kind: 'tool', status: 'running', ...extra });

test('one helper is open at a time, and choosing the agent again goes back to the conversation', async () => {
  const { store, changes } = await page([links]);
  store.select('x', 'a');
  assert.deepEqual([store.selected, store.helper.name, changes.splice(0)], ['x', 'Check links', ['select', 'helper']]);
  store.select('x');
  assert.deepEqual([store.selected, store.helper, changes.splice(0)], ['x', null, ['helper']]);
  store.select('x', 'gone'); // a moon that just went
  assert.deepEqual([store.helper, changes.splice(0)], [null, []]);
  store.select('x', 'a');
  changes.splice(0);
  store.select('y');
  assert.deepEqual([store.helper, changes], [null, ['select', 'helper']]);
});

test('an open helper stays when it leaves the map, and its steps keep coming in', async () => {
  const { store, answers, tell, update } = await page([links]);
  store.select('x', 'a');
  const loading = store.loadHelper();
  tell({ type: 'helper', id: 'x', helperId: 'a', item: step('s2', { status: 'ok' }) });
  tell({ type: 'helper', id: 'x', helperId: 'other', item: step('s9') });
  answers[0].done([step('s1'), step('s2')]);
  await loading;
  assert.deepEqual(store.helperItems.map((item) => [item.id, item.status]), [['s1', 'running'], ['s2', 'ok']]);

  update({ helpers: [{ ...links, status: 'done' }] });
  update({ helpers: [] });
  assert.equal(store.helper.status, 'done');
  store.select('x');
  update({ helpers: [links] });
  store.select('x', 'a');
  update({ helpers: [] }); // the chat was closed
  assert.deepEqual([store.helper.status, store.helper.activity], ['error', 'Stopped']);

  // An answer for a helper that is no longer open is nobody's business.
  update({ helpers: [links] });
  const late = store.loadHelper();
  store.select('y');
  answers[1].done([step('s1')]);
  await late;
  assert.deepEqual(store.helperItems, []);
  store.select('x', 'a');
  tell({ type: 'removed', id: 'x' });
  assert.deepEqual([store.selected, store.helper], [null, null]);
});

test('a helper is described in a few plain words', () => {
  assert.equal(helperWord({ kind: 'command', status: 'working', activity: '' }), 'Command running');
  assert.equal(helperWord({ kind: 'helper', status: 'working', activity: 'Reading a.md' }), 'Reading a.md');
  assert.equal(helperWord({ kind: 'helper', status: 'done', activity: '' }), 'Done');
  assert.equal(helperWord({ kind: 'helper', status: 'error', activity: 'Stopped' }), 'Stopped');
  assert.deepEqual([-5, 12_400, 245_000, 4_830_000].map(spent), ['0s', '12s', '4m', '1h 20m']);
});
