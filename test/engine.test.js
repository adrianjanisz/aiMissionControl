import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Engine } from '../src/main/engine.js';
import { Saves } from '../src/main/saves.js';

const tick = (ms = 5) => new Promise((done) => setTimeout(done, ms));

/** Stands in for the SDK. The test decides what Claude says. */
function fakeClaude() {
  const runs = [];
  function query({ prompt, options }) {
    const out = [];
    let wake = () => {};
    let ended = false;
    let failure = null;
    const run = {
      options, received: [], interrupted: 0, closed: false,
      say(message) { out.push({ session_id: 'session-1', ...message }); wake(); },
      die(error) { failure = error; ended = true; wake(); },
      ask: (tool, input, context = {}) => options.canUseTool(tool, input, { requestId: `r${Math.random()}`, ...context }),
    };
    runs.push(run);
    (async () => { for await (const message of prompt) run.received.push(message.message.content); })();
    const generator = (async function* () {
      for (;;) {
        if (out.length) yield out.shift();
        else if (failure) throw failure;
        else if (ended) return;
        else await new Promise((done) => (wake = done));
      }
    })();
    return Object.assign(generator, {
      interrupt: async () => { run.interrupted++; },
      setPermissionMode: async (mode) => ({ mode }),
      close: () => { run.closed = true; ended = true; wake(); },
    });
  }
  return { query, runs };
}

function setup({ dir = mkdtempSync(path.join(tmpdir(), 'eh-test-')), ...rest } = {}) {
  const claude = fakeClaude();
  const saves = new Saves(dir);
  const engine = new Engine({ query: claude.query, saves, makeFolder: async (name) => `C:\\agents\\${name}`, ...rest });
  const events = [];
  engine.on('event', (event) => events.push(structuredClone(event)));
  const status = (id) => engine.list().find((agent) => agent.id === id)?.status;
  return { ...claude, engine, events, saves, dir, status };
}

const start = (id) => ({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_start', message: { id } } });
const open = { type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } };
const delta = (text) => ({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } });
const says = (id, ...content) => ({ type: 'assistant', parent_tool_use_id: null, message: { id, content } });
const ok = { type: 'result', subtype: 'success', is_error: false, result: '' };

test('a turn streams text once and ends as done', async () => {
  const { engine, runs, events, status } = setup();
  const { id } = await engine.create({ name: 'Essay', prompt: 'Write it' });
  assert.equal(status(id), 'working');
  await tick();
  assert.deepEqual(runs[0].received, ['Write it']);
  for (const message of [start('m1'), open, delta('Hel'), delta('lo'), says('m1', { type: 'text', text: 'Hello' }), ok]) runs[0].say(message);
  await tick();
  const replies = engine.transcript(id).filter((item) => item.kind === 'assistant');
  assert.equal(replies.length, 1);
  assert.deepEqual([replies[0].text, replies[0].streaming], ['Hello', false]);
  // What the page builds from the events must match what the engine kept.
  const shown = events.filter((event) => event.type === 'item' && event.item.id === replies[0].id);
  assert.equal(shown[0].item.text, '');
  assert.equal(events.filter((event) => event.type === 'delta').map((event) => event.text).join(''), 'Hello');
  assert.equal(status(id), 'done');
  engine.markSeen(id);
  assert.equal(status(id), 'idle');
  engine.shutdown();
});

test('tool steps go from running to finished', async () => {
  const { engine, runs } = setup();
  const { id } = await engine.create({ prompt: 'Go' });
  runs[0].say(says('m1', { type: 'tool_use', id: 't1', name: 'Edit', input: { file_path: 'C:\\agents\\Go\\essay.md' } }));
  await tick();
  assert.equal(engine.list()[0].activity, 'Editing essay.md');
  runs[0].say({ type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'saved' }] } });
  await tick();
  const step = engine.transcript(id).find((item) => item.kind === 'tool');
  assert.deepEqual([step.status, step.output, step.detail], ['ok', 'saved', 'essay.md']);
  engine.shutdown();
});

test('approvals wait for the user, and "for this chat" never reaches saved settings', async () => {
  const { engine, runs, status } = setup();
  const { id } = await engine.create({ prompt: 'Go' });
  const suggestions = [{ type: 'addRules', rules: [{ toolName: 'Bash' }], behavior: 'allow', destination: 'localSettings' }];
  const answer = runs[0].ask('Bash', { command: 'npm test' }, { suggestions });
  const second = runs[0].ask('Bash', { command: 'rm -rf build' }, { suggestions, suppressAlwaysAllowRule: true });
  let agent = engine.list()[0];
  assert.deepEqual([agent.status, agent.pendingCount, agent.pending.detail, agent.pending.canAlways], ['needs', 2, 'npm test', true]);
  engine.respond(id, agent.pending.id, { allow: true, always: true });
  const result = await answer;
  assert.equal(result.behavior, 'allow');
  assert.equal(result.updatedPermissions[0].destination, 'session');
  agent = engine.list()[0];
  assert.deepEqual([agent.pending.detail, agent.pending.canAlways], ['rm -rf build', false]);
  engine.respond(id, agent.pending.id, { allow: false, message: 'keep the folder' });
  assert.deepEqual(await second, { behavior: 'deny', message: 'The user said no: keep the folder', interrupt: false });
  assert.equal(status(id), 'working');
  engine.shutdown();
});

test('only an explicit yes allows a request', async () => {
  const { engine, runs } = setup();
  const { id } = await engine.create({ prompt: 'Go' });
  for (const response of [undefined, {}, { allow: 'true' }, { always: true }]) {
    const answer = runs[0].ask('Bash', { command: 'x' });
    engine.respond(id, engine.list()[0].pending.id, response);
    assert.equal((await answer).behavior, 'deny');
  }
  engine.shutdown();
});

test('questions are answered through updatedInput', async () => {
  const { engine, runs } = setup();
  const { id } = await engine.create({ prompt: 'Go' });
  const input = { questions: [{ question: 'Which style?', header: 'Style', multiSelect: false, options: [{ label: 'MLA', description: '' }] }] };
  const answer = runs[0].ask('AskUserQuestion', input);
  const { pending } = engine.list()[0];
  assert.equal(pending.kind, 'question');
  engine.respond(id, pending.id, { answers: { 'Which style?': 'MLA' } });
  assert.deepEqual((await answer).updatedInput, { ...input, answers: { 'Which style?': 'MLA' } });
  engine.shutdown();
});

test('stop denies what was waiting and ends idle, not as an error', async () => {
  const { engine, runs, status } = setup();
  const { id } = await engine.create({ prompt: 'Go' });
  const answer = runs[0].ask('Bash', { command: 'x' });
  await engine.interrupt(id);
  assert.equal((await answer).behavior, 'deny');
  assert.equal(runs[0].interrupted, 1);
  assert.equal((await runs[0].ask('Bash', { command: 'y' })).behavior, 'deny');
  runs[0].say({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['aborted'] });
  await tick();
  assert.equal(status(id), 'idle');
  assert.ok(!engine.transcript(id).some((item) => item.tone === 'error'));
  engine.send(id, 'Carry on');
  assert.equal(status(id), 'working');
  engine.shutdown();
});

test('a crash shows an error and the next message resumes the same chat', async () => {
  const { engine, runs, status } = setup();
  const { id } = await engine.create({ prompt: 'Go' });
  runs[0].say(says('m1', { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'x' } }));
  await tick();
  runs[0].die(new Error('exit code 1'));
  await tick();
  assert.equal(status(id), 'error');
  assert.equal(engine.transcript(id).find((item) => item.kind === 'tool').status, 'error');
  engine.send(id, 'Again');
  assert.equal(runs[1].options.resume, 'session-1');
  engine.shutdown();
});

test('an expired login is reported and does not show raw error text', async () => {
  const { engine, runs } = setup();
  let signedOut = 0;
  engine.on('signed-out', () => signedOut++);
  const { id } = await engine.create({ prompt: 'Go' });
  runs[0].say({ ...says('m1', { type: 'text', text: 'Not logged in · Please run /login' }), error: 'authentication_failed' });
  await tick();
  assert.equal(signedOut, 1);
  assert.ok(!engine.transcript(id).some((item) => item.text?.includes('/login')));
  engine.shutdown();
});

test('a quiet chat closes its process, then resumes on the next message', async () => {
  const { engine, runs, status } = setup({ idleClose: 15 });
  const { id } = await engine.create({ prompt: 'Go' });
  runs[0].say(ok);
  await tick(60);
  assert.equal(runs[0].closed, true);
  assert.equal(status(id), 'done');
  engine.send(id, 'More');
  assert.equal(runs.length, 2);
  assert.equal(runs[1].options.resume, 'session-1');
  engine.shutdown();
});

test('helpers come and go without filling the transcript', async () => {
  const { engine, runs } = setup();
  const { id } = await engine.create({ prompt: 'Go' });
  runs[0].say({ type: 'system', subtype: 'task_started', task_id: 'a1', task_type: 'local_agent', description: 'Check links' });
  runs[0].say({ ...says('m9', { type: 'text', text: 'inner talk' }), parent_tool_use_id: 't1' });
  await tick();
  assert.deepEqual(engine.list()[0].helpers, [{ id: 'a1', name: 'Check links', status: 'working' }]);
  assert.ok(!engine.transcript(id).some((item) => item.text === 'inner talk'));
  runs[0].say({ type: 'system', subtype: 'task_notification', task_id: 'a1', status: 'completed', summary: '' });
  await tick();
  assert.equal(engine.list()[0].helpers[0].status, 'done');
  engine.shutdown();
});

test('agents survive a restart, and one cut off mid-turn says so once', async () => {
  const first = setup();
  const { id } = await first.engine.create({ name: 'Essay', prompt: 'Go', mode: 'plan' });
  first.runs[0].say(says('m1', { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'x' } }));
  await tick();
  first.engine.shutdown();

  const second = setup({ dir: first.dir });
  assert.deepEqual([second.status(id), second.engine.list()[0].mode], ['idle', 'plan']);
  assert.equal(second.engine.transcript(id).find((item) => item.kind === 'tool').status, 'error');
  second.engine.shutdown();

  const third = setup({ dir: first.dir });
  assert.equal(third.engine.transcript(id).filter((item) => item.text?.startsWith('The app closed')).length, 1);
  third.engine.send(id, 'Carry on');
  assert.equal(third.runs[0].options.resume, 'session-1');
  third.engine.shutdown();
});

test('removing an agent stops it and sets its transcript aside', async () => {
  const { engine, runs, events, dir } = setup();
  const { id } = await engine.create({ prompt: 'Go' });
  const answer = runs[0].ask('Bash', { command: 'x' });
  engine.remove(id);
  assert.equal((await answer).behavior, 'deny');
  assert.equal(runs[0].closed, true);
  runs[0].say(ok);
  await tick();
  assert.deepEqual(engine.list(), []);
  assert.equal(events.at(-1).type, 'removed');
  assert.deepEqual(readdirSync(path.join(dir, 'transcripts', 'removed')), [`${id}.json`]);
  assert.throws(() => engine.send(id, 'hi'), /no longer on the map/);
  engine.shutdown();
});

test("an untrusted folder's own settings are left out", async () => {
  const { engine, runs } = setup({ trustFolder: async () => false });
  await engine.create({ prompt: 'Go', cwd: 'C:\\downloads\\repo' });
  assert.deepEqual(runs[0].options.settingSources, ['user']);
  await engine.create({ prompt: 'Two', cwd: 'c:\\Downloads\\repo' });
  assert.ok(engine.transcript(engine.list()[1].id).some((item) => item.text?.includes('works in this folder too')));
  engine.shutdown();
});
