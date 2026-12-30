import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Engine } from '../src/main/engine.js';
import { Saves } from '../src/main/saves.js';
import { memoryLevel, memoryShare, memoryWords } from '../src/renderer/ui/words.js';
import { fakeClaude, ok, says, start, tick } from './fakes.js';

const temp = () => mkdtempSync(path.join(tmpdir(), 'eh-test-'));

function setup(dir = temp()) {
  const claude = fakeClaude();
  const engine = new Engine({ query: claude.query, saves: new Saves(dir), makeFolder: async (name) => path.join(dir, name) });
  return { ...claude, engine, dir, agent: () => engine.list()[0] };
}

test('how full the memory is comes with a reply and is kept', async () => {
  const { engine, runs, dir, agent } = setup();
  const { id } = await engine.create({ prompt: 'Go' });
  assert.equal(agent().memory, null);
  let usage = { totalTokens: 90_000, maxTokens: 400_000, isAutoCompactEnabled: true, autoCompactThreshold: 367_000 };
  runs[0].query.getContextUsage = async () => usage;
  runs[0].say(ok);
  await tick();
  assert.deepEqual(agent().memory, { used: 90_000, room: 367_000, shortens: true });

  await engine.send(id, 'More');
  runs[0].say({ ...start('m2'), event: { type: 'message_start', message: { id: 'm2', usage: { input_tokens: 10, cache_read_input_tokens: 120_000, cache_creation_input_tokens: 500 } } } });
  runs[0].say(says('m2', { type: 'text', text: 'Hi' }));
  await tick();
  assert.equal(agent().memory.used, 120_510);
  usage = { totalTokens: 0, maxTokens: 400_000 }; // nothing worth keeping
  runs[0].say(ok);
  await tick();
  assert.equal(agent().memory.used, 120_510);
  await engine.flush?.();
  engine.shutdown();
  assert.deepEqual(setup(dir).agent().memory, { used: 120_510, room: 367_000, shortens: true });
});

test('the words for memory', () => {
  assert.equal(memoryShare({ used: 90_000, room: 367_000 }), 25);
  assert.equal(memoryShare({ used: 380_000, room: 367_000 }), 100);
  assert.deepEqual([10, 75, 90].map(memoryLevel), ['normal', 'warm', 'high']);
  assert.match(memoryWords({ used: 1, room: 2, shortens: true }), /50% full\. When it is full, Claude shortens/);
  assert.match(memoryWords({ used: 1, room: 2, shortens: false }), /send \/compact to go on/);
});
