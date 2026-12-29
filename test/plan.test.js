// What happens when a plan is approved, or not.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Engine } from '../src/main/engine.js';
import { Saves } from '../src/main/saves.js';
import { fakeClaude, ok, tick } from './fakes.js';

const PLAN = { plan: '# Plan\n\n1. Write it', planFilePath: 'C:\\plans\\a.md' };

function setup({ dir = mkdtempSync(path.join(tmpdir(), 'eh-test-')) } = {}) {
  const claude = fakeClaude();
  const engine = new Engine({ query: claude.query, saves: new Saves(dir), makeFolder: async (name) => `C:\\agents\\${name}` });
  const notes = (id) => engine.transcript(id).filter((item) => item.kind === 'notice').map((item) => item.text);
  return { ...claude, engine, dir, notes };
}
const says = (mode, subtype = 'status') => ({ type: 'system', subtype, permissionMode: mode });

test('a chat that starts on Plan goes on in Auto, and stays there after a restart', async () => {
  const { engine, runs, dir, notes } = setup();
  const { id } = await engine.create({ prompt: 'Go', mode: 'plan' });
  const answer = runs[0].ask('ExitPlanMode', PLAN);
  const { status, activity, pending } = engine.list()[0];
  assert.deepEqual([status, activity, pending.plan, pending.next], ['needs', 'Has a plan for you', PLAN.plan, 'auto']);
  engine.respond(id, pending.id, { allow: true });
  assert.deepEqual(await answer, { behavior: 'allow', updatedInput: PLAN, updatedPermissions: [{ type: 'setMode', mode: 'auto', destination: 'session' }] });
  runs[0].say(says('auto'));
  runs[0].say(ok);
  await tick();
  assert.equal(engine.list()[0].mode, 'auto');
  assert.deepEqual(notes(id), ['You started the plan. Permissions are now on Auto.']);
  assert.ok(engine.transcript(id).some((item) => item.kind === 'assistant' && item.text === PLAN.plan)); // still there to read
  engine.shutdown();

  const again = setup({ dir });
  assert.equal(again.engine.list()[0].mode, 'auto');
  again.engine.send(id, 'More');
  assert.equal(again.runs[0].options.permissionMode, 'auto');
  again.engine.shutdown();
});

test('a chat that was put on Plan goes back to what it was on, unless another mode is picked', async () => {
  const { engine, runs, dir } = setup();
  const { id } = await engine.create({ prompt: 'Go', mode: 'acceptEdits' });
  await engine.setMode(id, 'plan');
  await engine.setMode(id, 'plan');
  engine.shutdown();

  const again = setup({ dir }); // it still knows after a restart
  again.engine.send(id, 'Plan it');
  const first = again.runs[0].ask('ExitPlanMode', PLAN);
  assert.equal(again.engine.list()[0].pending.next, 'acceptEdits');
  again.engine.respond(id, again.engine.list()[0].pending.id, { allow: true, mode: 'default' });
  assert.equal((await first).updatedPermissions[0].mode, 'default');
  assert.equal(again.engine.list()[0].mode, 'default');

  // Claude can go to Plan by itself too.
  again.runs[0].say(says('plan'));
  await tick();
  assert.equal(again.engine.list()[0].mode, 'plan');
  const second = again.runs[0].ask('ExitPlanMode', PLAN);
  assert.equal(again.engine.list()[0].pending.next, 'default');
  again.engine.respond(id, again.engine.list()[0].pending.id, { allow: true, mode: 'bypassPermissions' }); // not one of ours
  assert.equal((await second).updatedPermissions[0].mode, 'default');
  again.engine.shutdown();
});

test('asking for changes keeps it on Plan', async () => {
  const { engine, runs, notes } = setup();
  const { id } = await engine.create({ prompt: 'Go', mode: 'plan' });
  const first = runs[0].ask('ExitPlanMode', PLAN);
  engine.respond(id, engine.list()[0].pending.id, { allow: false, message: 'only two chapters' });
  const { behavior, message, updatedPermissions } = await first;
  assert.deepEqual([behavior, updatedPermissions], ['deny', undefined]);
  assert.match(message, /only two chapters/);
  const second = runs[0].ask('ExitPlanMode', PLAN);
  engine.respond(id, engine.list()[0].pending.id, {});
  assert.equal((await second).behavior, 'deny');
  assert.equal(engine.list()[0].mode, 'plan');
  assert.deepEqual(notes(id), ['You asked for changes: only two chapters', 'You said no to this plan.']);
  engine.shutdown();
});

test('a model without Auto starts on Manual, and says so when Auto was picked anyway', async () => {
  const { engine, runs, notes } = setup();
  const model = (value, auto) => ({ value, id: value, name: value, description: '', efforts: [], auto, older: false });
  engine.setModels([model('', true), model('old', false)]);
  const { id } = await engine.create({ prompt: 'Go', mode: 'plan', model: 'old' });
  runs[0].ask('ExitPlanMode', PLAN);
  assert.equal(engine.list()[0].pending.next, 'default');
  engine.respond(id, engine.list()[0].pending.id, { allow: true, mode: 'auto' });
  runs[0].say(says('default')); // what Claude Code does then, without an error
  runs[0].say(says('default', 'init'));
  await tick();
  assert.equal(engine.list()[0].mode, 'default');
  assert.deepEqual(notes(id), ['You started the plan. Permissions are now on Auto.', 'Auto does not work with this model. It asks you first.']);
  engine.shutdown();
});
