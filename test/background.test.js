// What goes on when a turn is over: helpers, and commands left running in the background.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { plainText } from '../src/main/describe.js';
import { Engine } from '../src/main/engine.js';
import { Saves } from '../src/main/saves.js';
import { command, ended, fakeClaude, live, ok, says, start, started, tick } from './fakes.js';

function setup({ dir = mkdtempSync(path.join(tmpdir(), 'eh-test-')), ...rest } = {}) {
  const claude = fakeClaude();
  const engine = new Engine({ query: claude.query, saves: new Saves(dir), makeFolder: async (name) => `C:\\agents\\${name}`, ...rest });
  const look = () => engine.list()[0];
  const now = () => [look().status, look().activity];
  const notes = () => engine.transcript(look().id).filter((item) => item.kind === 'notice').map((item) => item.text);
  const step = (id) => engine.transcript(look().id).find((item) => item.id === id);
  return { ...claude, engine, dir, look, now, notes, step };
}

const launch = (id, name) => [
  says(`m-${id}`, { type: 'tool_use', id: `t-${id}`, name: 'Bash', input: { command: 'npm test', description: name } }),
  command(id, name),
  { type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: `t-${id}`, content: `Command running in background with ID: ${id}. Output is…` }] } },
];

/** An agent whose turn is over while these still run. */
async function leave(all, ...messages) {
  const { id } = await all.engine.create({ prompt: 'Go' });
  for (const message of [...messages, ok]) all.runs[0].say(message);
  await tick();
  return id;
}

test('a chat stays open while a command runs, and Claude reports when it is done', async () => {
  const all = setup({ idleClose: 40 });
  const { engine, runs, look, now, notes, step } = all;
  const id = await leave(all, ...launch('b1', 'Run the tests'));
  assert.deepEqual(now(), ['done', 'Still running: Run the tests']);
  assert.deepEqual([look().helpers[0].kind, look().helpers[0].status], ['command', 'working']);
  assert.deepEqual([step('t-b1').status, step('t-b1').output], ['ok', 'It runs in the background.']);
  assert.equal(engine.isBusy(), true);
  engine.markSeen(id);
  assert.deepEqual(now(), ['idle', 'Still running: Run the tests']);
  await tick(150);
  assert.equal(runs[0].closed, false);

  runs[0].printed.b1 = '\u001b[32m14 passed\u001b[0m\r\n';
  runs[0].say(ended('b1', 'completed', 'Background command completed'));
  runs[0].say(live());
  await tick();
  assert.equal(look().helpers[0].status, 'done');
  assert.deepEqual(now(), ['idle', '']);
  assert.deepEqual(notes(), ['"Run the tests" is done.']);
  assert.equal(step('t-b1').output, '14 passed\n');
  runs[0].say({ type: 'system', subtype: 'init', permissionMode: 'default' }); // it goes on by itself
  await tick();
  assert.deepEqual(now(), ['working', 'Thinking']);
  for (const message of [start('m2'), says('m2', { type: 'text', text: 'All tests pass.' }), ok]) runs[0].say(message);
  await tick();
  assert.deepEqual(now(), ['done', 'Finished']);
  assert.equal(engine.transcript(id).at(-1).text, 'All tests pass.');
  await tick(150);
  assert.deepEqual([runs[0].closed, engine.isBusy()], [true, false]); // quiet now
  engine.shutdown();
});

test('only what is left running counts, not what the turn waits for', async () => {
  const all = setup();
  const { runs, look, now } = all;
  await leave(all,
    { ...command('f1', 'Build'), is_backgrounded: false }, // over before the turn is
    { ...command('w1', 'Watch'), ambient: true },
    { ...started('h1', 'Read notes'), is_backgrounded: false },
  );
  assert.deepEqual(now(), ['done', 'Finished']);
  assert.deepEqual(look().helpers.map(({ id, status, activity }) => [id, status, activity]), [['h1', 'error', 'Stopped']]);
  all.engine.send(look().id, 'Again');
  runs[0].say({ ...command('f2', 'Serve'), is_backgrounded: false });
  await tick();
  assert.equal(look().helpers.some((helper) => helper.id === 'f2'), false);
  runs[0].say({ type: 'system', subtype: 'task_updated', task_id: 'f2', patch: { is_backgrounded: true } });
  runs[0].say(ok);
  await tick();
  assert.deepEqual(now(), ['done', 'Still running: Serve']);
  all.engine.shutdown();
});

test('the full list wins when a message was missed', async () => {
  const all = setup();
  const { runs, look, now } = all;
  await leave(all, live(started('a', 'Check links'), command('b', 'Serve')), started('a', 'Check links'));
  assert.deepEqual(look().helpers.map(({ id, kind }) => [id, kind]), [['a', 'helper'], ['b', 'command']]);
  assert.deepEqual(now(), ['done', 'Still running: Check links and 1 more']);
  runs[0].say(live(command('b', 'Serve')));
  await tick();
  assert.deepEqual(now(), ['done', 'Still running: Serve']);
  runs[0].say(live());
  await tick();
  assert.deepEqual([now(), look().helpers], [['done', 'Finished'], []]);

  // A helper that is asked something again is the same one, and a late word about its first run changes nothing.
  runs[0].say(started('a', 'Check links', { run_id: 'r1' }));
  runs[0].say({ ...ended('a'), run_id: 'r1' });
  runs[0].say(live(started('a', 'Check links', { run_id: 'r2' })));
  runs[0].say({ ...ended('a'), run_id: 'r1' });
  await tick();
  assert.deepEqual(look().helpers.map(({ id, status }) => [id, status]), [['a', 'working']]);
  all.engine.shutdown();
});

test('stop ends the turn, and background work has its own stop', async () => {
  const all = setup();
  const { engine, runs, now, notes, look } = all;
  const { id } = await engine.create({ prompt: 'Go' });
  assert.equal(runs[0].options.perTaskStopAffordance, true); // without it Claude Code ends everything
  runs[0].say(command('b1', 'Serve'));
  await tick();
  await engine.interrupt(id);
  runs[0].say({ type: 'result', subtype: 'error_during_execution', is_error: true });
  await tick();
  assert.deepEqual(now(), ['idle', 'Still running: Serve']);
  assert.deepEqual([runs[0].closed, runs[0].stopped], [false, []]);

  runs[0].stuck = 'no such task';
  await assert.rejects(engine.stopHelper(id, 'b1'), /could not stop it/);
  runs[0].stuck = null;
  await engine.stopHelper(id, 'b1');
  await engine.stopHelper(id, 'nope');
  assert.deepEqual(runs[0].stopped, ['b1']);
  runs[0].say(ended('b1', 'stopped', 'Serve'));
  await tick();
  assert.deepEqual([now(), look().helpers[0].activity], [['idle', ''], 'Stopped']);
  assert.deepEqual(notes(), ['You stopped this turn.', 'You stopped "Serve".']);
  engine.shutdown();
});

test('a helper can ask when the turn is over, and stop then stops that helper', async () => {
  const all = setup();
  const { engine, runs, look, now } = all;
  const id = await leave(all, started('a', 'Check links'));
  const first = runs[0].ask('Bash', { command: 'curl x' }, { agentID: 'a' });
  assert.equal(look().status, 'needs');
  assert.match(look().pending.description, /^Asked by the helper "Check links"\./);
  engine.respond(id, look().pending.id, { allow: true });
  assert.equal((await first).behavior, 'allow');
  assert.deepEqual(now(), ['done', 'Still running: Check links']);
  const second = runs[0].ask('Bash', { command: 'curl y' }, { agentID: 'a' });
  await engine.interrupt(id);
  assert.equal((await second).behavior, 'deny');
  assert.deepEqual([runs[0].stopped, runs[0].interrupted, runs[0].closed], [['a'], 0, false]);

  // Stopping a turn leaves the question of a helper in the background alone.
  engine.send(id, 'More');
  runs[0].say(started('c', 'Find photos'));
  await tick();
  const third = runs[0].ask('Bash', { command: 'curl z' }, { agentID: 'c' });
  const turn = runs[0].ask('Bash', { command: 'dir' });
  await engine.interrupt(id);
  assert.equal((await turn).behavior, 'deny');
  assert.equal(look().pending.detail, 'curl z');
  engine.respond(id, look().pending.id, { allow: true });
  assert.equal((await third).behavior, 'allow');
  engine.shutdown();
});

test('a chat with work in the background cannot be hidden, and deleting it ends the work', async () => {
  const disk = { isOwn: async () => false, claudeFiles: async () => [], trash: async () => {} };
  const all = setup({ disk, closingTime: 5 });
  const { engine, runs } = all;
  const id = await leave(all, command('b', 'Serve'));
  assert.throws(() => engine.hide(id), /^Error: "Serve" is still running\. Stop it first, or wait until it is done\.$/);
  await assert.rejects(engine.openInClaude(id), /"Serve" is still running/);
  runs[0].say(started('a', 'Check links'));
  await tick();
  assert.throws(() => engine.hide(id), /^Error: "Serve" and 1 more are still running\. Stop them first/);
  assert.equal(runs[0].closed, false);
  await engine.remove(id);
  assert.deepEqual([runs[0].stopped, runs[0].closed, engine.list()], [['b', 'a'], true, []]);
});

test('work that is cut off is always mentioned', async () => {
  const crash = setup();
  await leave(crash, command('b', 'Serve'));
  crash.runs[0].die(new Error('exit code 1'));
  await tick();
  assert.deepEqual(crash.now(), ['error', 'Stopped with an error']);
  assert.deepEqual(crash.notes(), ['Claude stopped unexpectedly, so it will not hear from "Serve". Send a message to carry on.']);

  const closed = setup();
  await leave(closed, command('b', 'Serve'));
  closed.engine.shutdown();
  for (const _again of [1, 2]) {
    const next = setup({ dir: closed.dir });
    assert.deepEqual(next.notes(), ['The app closed while "Serve" was still running. Send a message to carry on.']);
    assert.deepEqual(next.now(), ['done', 'Finished']);
    next.engine.shutdown();
  }
});

test('work in the background is stopped by name before its Claude goes', async () => {
  const all = setup();
  const { engine, runs } = all;
  const id = await leave(all, command('b', 'Serve'), command('c', 'Watch'));
  const order = [];
  const { stopTask, close } = runs[0].query;
  runs[0].query.stopTask = async (task) => {
    await tick(150);
    runs[0].say(ended(task, 'stopped')); // reading this must not end the rest
    order.push(task);
    return stopTask(task);
  };
  runs[0].query.close = () => (order.push('closed'), close());
  const gone = engine.shutdown();
  assert.equal(runs[0].closed, false);
  const sent = engine.send(id, 'Hello?'); // waits, so two never write to one chat
  await tick();
  assert.equal(runs.length, 1);
  await gone;
  assert.deepEqual(order, ['b', 'c', 'closed']);
  await sent;
  assert.equal(runs.length, 2);
  engine.shutdown();
});

test('what a program printed is shown as plain text', () => {
  assert.equal(plainText('\u001b]0;npm\u0007\u001b[1mBuild\u001b[0m\r\n10%\r 50%\r100%\r\ndone\r'), 'Build\n100%\ndone\r');
});
