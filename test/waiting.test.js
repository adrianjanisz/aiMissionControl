import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Engine } from '../src/main/engine.js';
import { Saves } from '../src/main/saves.js';
import { whyWaiting } from '../src/main/waiting.js';
import { fakeClaude, ok, start, tick } from './fakes.js';

function setup() {
  const claude = fakeClaude();
  const engine = new Engine({ query: claude.query, saves: new Saves(mkdtempSync(path.join(tmpdir(), 'eh-test-'))), makeFolder: async (name) => `C:\\agents\\${name}` });
  return { ...claude, engine, agent: () => engine.list()[0] };
}

const retry = (attempt, extra = {}) => ({ type: 'system', subtype: 'api_retry', attempt, max_retries: 10, retry_delay_ms: 500, error_status: null, error: 'unknown', ...extra });

test('a retry says what Claude is waiting for', () => {
  assert.equal(whyWaiting(retry(1)), '');
  assert.equal(whyWaiting(retry(2)), 'No connection, trying again');
  assert.equal(whyWaiting(retry(3, { error_status: 529, error: 'overloaded' })), 'Claude is busy, trying again');
  assert.equal(whyWaiting(retry(3, { error_status: 429, error: 'rate_limit' })), 'Claude is busy, trying again');
  assert.equal(whyWaiting(retry(3, { error_status: 500, error: 'server_error' })), 'Claude has a problem, trying again');
  assert.equal(whyWaiting(retry(2, { no_response: { waited_ms: 1, retry_wait_ms: 1 } })), 'No answer yet, trying again');
  assert.equal(whyWaiting(retry(1, { usage_limit: { resets_at: 1 } })), 'Waiting for your limit to reset');
});

test('a lost connection shows until Claude is back', async () => {
  const { engine, runs, agent } = setup();
  await engine.create({ prompt: 'Go' });
  runs[0].say(retry(1));
  await tick();
  assert.equal(agent().activity, 'Thinking');
  runs[0].say(retry(2));
  await tick();
  assert.deepEqual([agent().status, agent().activity], ['working', 'No connection, trying again']);
  runs[0].say(start('m1'));
  await tick();
  assert.equal(agent().activity, 'Thinking');
  runs[0].say(ok);
  await tick();
  runs[0].say(retry(4));
  await tick();
  assert.deepEqual([agent().status, agent().activity], ['done', 'Finished']);
  engine.shutdown();
});
