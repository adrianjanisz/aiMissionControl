import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { claudeFiles, countFiles, isOwnFolder } from '../src/main/deleting.js';
import { Engine } from '../src/main/engine.js';
import { makeFolder, renameEmptyFolder } from '../src/main/folders.js';
import { Saves } from '../src/main/saves.js';
import { EFFORTS, nearestEffort } from '../src/renderer/efforts.js';
import { ticking } from '../src/renderer/ui/words.js';
import { delta, fakeClaude, ok, open, says, start, tick } from './fakes.js';

function setup({ dir = mkdtempSync(path.join(tmpdir(), 'eh-test-')), ...rest } = {}) {
  const claude = fakeClaude();
  const saves = new Saves(dir);
  const engine = new Engine({ query: claude.query, saves, makeFolder: async (name) => `C:\\agents\\${name}`, ...rest });
  const events = [];
  engine.on('event', (event) => events.push(structuredClone(event)));
  const status = (id) => engine.list().find((agent) => agent.id === id)?.status;
  return { ...claude, engine, events, saves, dir, status };
}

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
  const [{ startedAt, ...helper }] = engine.list()[0].helpers;
  assert.deepEqual(helper, { id: 'a1', name: 'Check links', kind: 'helper', status: 'working', activity: '' });
  assert.ok(Date.now() - startedAt < 1000);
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

/** An engine over real temporary folders. "trash" moves things to a bin folder, as Windows does. */
function setupOnDisk() {
  const root = mkdtempSync(path.join(tmpdir(), 'eh-test-'));
  const [parent, home, bin, chosen] = ['AI Mission Control', 'claude', 'bin', 'my project'].map((name) => path.join(root, name));
  for (const dir of [parent, home, bin, chosen]) mkdirSync(dir);
  writeFileSync(path.join(chosen, 'mine.txt'), 'precious');
  const trashed = [];
  const broken = { on: false };
  const disk = {
    isOwn: (folder) => isOwnFolder(parent, folder),
    count: countFiles,
    claudeFiles: (sessions, folderGone) => claudeFiles(home, sessions, folderGone),
    async trash(item) {
      if (broken.on) throw new Error('in use');
      if (!existsSync(item)) return;
      renameSync(item, path.join(bin, String(trashed.length)));
      trashed.push(path.relative(root, item));
    },
  };
  const all = setup({ dir: path.join(root, 'data'), makeFolder: (name) => makeFolder(parent, name), disk, closingTime: 5 });
  /** What Claude Code would leave behind for a chat. */
  const remember = (project, session) => {
    const dir = path.join(home, 'projects', project);
    mkdirSync(path.join(dir, 'memory'), { recursive: true });
    writeFileSync(path.join(dir, `${session}.jsonl`), '{}');
    return dir;
  };
  return { ...all, root, parent, home, chosen, trashed, broken, remember };
}
const SESSION = '11111111-2222-4333-8444-555555555555';
const OTHER = '99999999-2222-4333-8444-555555555555';

test('deleting a chat takes the folder the app made, Claude\'s memory and the transcript', async () => {
  const { engine, runs, events, remember, parent, saves, dir } = setupOnDisk();
  const { id, cwd } = await engine.create({ name: 'Essay', prompt: 'Go' });
  writeFileSync(path.join(cwd, 'essay.md'), 'text');
  runs[0].say({ ...ok, session_id: SESSION });
  await tick();
  const project = remember('essay', SESSION);
  const waiting = runs[0].ask('Bash', { command: 'x' });
  assert.deepEqual(await engine.removal(id), { folder: cwd, made: true, shared: false, claude: false, files: 1 });
  const going = engine.remove(id, { folder: true });
  await assert.rejects(engine.send(id, 'hi'), /being deleted/);
  await going;
  assert.equal((await waiting).behavior, 'deny');
  assert.equal(runs[0].closed, true);
  assert.deepEqual(engine.list(), []);
  assert.equal(events.at(-1).type, 'removed');
  assert.deepEqual([existsSync(cwd), existsSync(project), existsSync(parent)], [false, false, true]);
  saves.flush();
  assert.deepEqual(readdirSync(path.join(dir, 'transcripts')), []);
  assert.ok(!readFileSync(path.join(dir, 'agents.json'), 'utf8').includes(id));
});

test('a folder the user chose is never deleted, whatever is asked', async () => {
  const { engine, runs, chosen, remember, status } = setupOnDisk();
  const { id } = await engine.create({ prompt: 'Go', cwd: chosen });
  runs[0].say({ ...ok, session_id: SESSION });
  await tick();
  const project = remember('mine', SESSION);
  remember('mine', OTHER);
  assert.equal((await engine.removal(id)).made, false);
  await assert.rejects(engine.remove(id, { folder: true }), /has to stay/);
  assert.equal(status(id), 'done');
  await engine.remove(id);
  assert.equal(readFileSync(path.join(chosen, 'mine.txt'), 'utf8'), 'precious');
  // Another chat's memory in the same project stays.
  assert.deepEqual(readdirSync(project).sort(), [`${OTHER}.jsonl`, 'memory']);
});

test('a folder another agent works in stays', async () => {
  const { engine } = setupOnDisk();
  const first = await engine.create({ name: 'Essay' });
  mkdirSync(path.join(first.cwd, 'part two'));
  await engine.create({ name: 'Second', cwd: path.join(first.cwd, 'part two') });
  assert.equal((await engine.removal(first.id)).shared, true);
  await assert.rejects(engine.remove(first.id, { folder: true }), /has to stay/);
  await engine.remove(first.id);
  assert.equal(existsSync(first.cwd), true);
});

test('if the folder is locked, nothing is lost and it can be tried again', async () => {
  const { engine, broken } = setupOnDisk();
  const { id, cwd } = await engine.create({ name: 'Essay', prompt: 'Go' });
  broken.on = true;
  await assert.rejects(engine.remove(id, { folder: true }), /Nothing was deleted/);
  assert.equal(existsSync(cwd), true);
  assert.ok(engine.transcript(id).some((item) => item.text === 'Go'));
  broken.on = false;
  await engine.remove(id, { folder: true });
  assert.equal(existsSync(cwd), false);
});

test('only real folders directly inside the app\'s own folder count as its own', async () => {
  const { parent, chosen, root } = setupOnDisk();
  mkdirSync(path.join(parent, 'a', 'b'), { recursive: true });
  symlinkSync(chosen, path.join(parent, 'link'), 'junction');
  assert.equal(await isOwnFolder(parent, path.join(parent, 'a')), true);
  for (const folder of [parent, root, chosen, path.join(parent, 'a', 'b'), path.join(parent, 'link'), path.join(parent, 'gone'),
    path.join(parent, 'a', '..', '..', 'my project'), path.join(parent, '..'), '']) {
    assert.equal(await isOwnFolder(parent, folder), false, folder);
  }
  // Counting does not follow links out of the folder either.
  assert.equal(await countFiles(parent), 1);
});

test('a strange session id cannot point at other files', async () => {
  const { home, remember } = setupOnDisk();
  remember('p', SESSION);
  assert.deepEqual(await claudeFiles(home, ['..', '', '../../x', 'memory'], true), []);
});

test('the model and effort can change mid-chat and are kept', async () => {
  const { engine, runs, dir } = setup();
  engine.setModels([
    { value: '', name: 'Default', description: '', efforts: ['low', 'high', 'max'], older: false },
    { value: 'sonnet', name: 'Sonnet', description: '', efforts: ['low', 'high'], older: false },
    { value: 'old', name: 'Old', description: '', efforts: [], older: true },
  ]);
  const { id } = await engine.create({ prompt: 'Go', effort: 'max' });
  assert.deepEqual([runs[0].options.model, runs[0].options.effort], ['default', 'max']);
  await engine.setModel(id, 'sonnet');
  assert.deepEqual([runs[0].models, runs[0].efforts], [['sonnet'], ['high']]); // sonnet has no max here
  assert.equal(engine.list()[0].effort, 'high');
  await engine.setModel(id, 'old'); // has no levels, so the choice waits for a model that does
  await assert.rejects(engine.setEffort(id, 'low'), /effort level/);
  await engine.setModel(id, 'sonnet');
  assert.deepEqual(runs[0].efforts, ['high', null, 'high']);
  await assert.rejects(engine.setEffort(id, 'max'), /effort level/);
  await assert.rejects(engine.setModel(id, 'nope'), /not available/);
  await assert.rejects(engine.create({ prompt: 'x', model: 'old', effort: 'low' }), /effort level/);
  engine.shutdown();

  const again = setup({ dir });
  again.engine.send(id, 'More');
  assert.deepEqual([again.runs[0].options.model, again.runs[0].options.effort], ['sonnet', 'high']);
  again.engine.shutdown();
});

test('auto is passed on, and says so when the model does not have it', async () => {
  const { engine, runs } = setup();
  const { id } = await engine.create({ prompt: 'Go', mode: 'auto' });
  assert.equal(runs[0].options.permissionMode, 'auto');
  const notes = () => engine.transcript(id).filter((item) => item.kind === 'notice').map((item) => item.text);
  runs[0].say({ type: 'system', subtype: 'init', permissionMode: 'auto' });
  await tick();
  assert.deepEqual([engine.list()[0].mode, notes()], ['auto', []]);
  runs[0].say({ type: 'system', subtype: 'init', permissionMode: 'default' });
  runs[0].say({ type: 'system', subtype: 'init', permissionMode: 'default' });
  await tick();
  assert.deepEqual([engine.list()[0].mode, notes()], ['default', ['Auto does not work with this model. It asks you first.']]);
  runs[0].refuse = 'Cannot set permission mode to auto: auto mode unavailable for this model';
  await assert.rejects(engine.setMode(id, 'auto'), /^Error: Auto does not work with this model\.$/);
  assert.equal(engine.list()[0].mode, 'default');
  engine.shutdown();
});

test('effort is medium until somebody chooses', async () => {
  const { engine, runs } = setup();
  await engine.create({ prompt: 'Go' });
  assert.equal(engine.list()[0].effort, 'medium');
  assert.equal(runs[0].options.effort, 'medium');
  engine.shutdown();
  assert.equal(nearestEffort('xhigh', ['low', 'medium', 'high', 'max']), 'high');
  assert.equal(nearestEffort('low', ['high', 'max']), 'high');
  assert.equal(nearestEffort('', EFFORTS), 'medium');
});

test("an untrusted folder's own settings are left out", async () => {
  const { engine, runs } = setup({ trustFolder: async () => false });
  await engine.create({ prompt: 'Go', cwd: 'C:\\downloads\\repo' });
  assert.deepEqual(runs[0].options.settingSources, ['user']);
  await engine.create({ prompt: 'Two', cwd: 'c:\\Downloads\\repo' });
  assert.ok(engine.transcript(engine.list()[1].id).some((item) => item.text?.includes('works in this folder too')));
  engine.shutdown();
});

test('a chat opens empty and is named by its first real message', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'eh-test-'));
  const parent = path.join(dir, 'AI Mission Control');
  const options = { dir, makeFolder: (name) => makeFolder(parent, name), renameFolder: renameEmptyFolder };
  const { engine, runs, saves } = setup(options);
  const find = (from, id) => from.list().find((agent) => agent.id === id);
  const { id, cwd, status } = await engine.create({ name: ' ' });
  assert.equal(cwd, path.join(parent, 'New agent'));
  assert.equal(status, 'idle');
  assert.equal(runs.length, 0);
  assert.deepEqual(engine.transcript(id), []);

  // Still waiting for a name after the app was closed in between.
  saves.flush();
  const later = setup(options);
  later.engine.send(id, 'Please write a history essay about the flood');
  assert.equal(find(later.engine, id).name, 'Write a history essay');
  assert.equal(find(later.engine, id).cwd, path.join(parent, 'Write a history essay'));
  assert.equal(later.runs[0].options.cwd, path.join(parent, 'Write a history essay'));
  assert.deepEqual(readdirSync(parent), ['Write a history essay']);
  later.engine.send(id, 'Now something else entirely');
  assert.equal(find(later.engine, id).name, 'Write a history essay');
});

test('a folder keeps its name once it is in use, and a chosen name is never replaced', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'eh-test-'));
  const { engine, runs } = setup({ dir, makeFolder: (name) => makeFolder(dir, name), renameFolder: renameEmptyFolder });
  const find = (id) => engine.list().find((agent) => agent.id === id);

  const greeted = await engine.create({});
  engine.send(greeted.id, 'hey');
  assert.equal(find(greeted.id).name, 'New agent');
  runs[0].say(ok);
  await tick();
  engine.send(greeted.id, 'Plan a trip to Kraków');
  assert.equal(find(greeted.id).name, 'Plan a trip to Kraków');
  assert.equal(find(greeted.id).cwd, greeted.cwd);

  const filled = await engine.create({});
  writeFileSync(path.join(filled.cwd, 'notes.md'), 'x');
  engine.send(filled.id, 'Sort my notes');
  assert.equal(find(filled.id).cwd, filled.cwd);

  const renamed = await engine.create({});
  engine.rename(renamed.id, 'Mine');
  engine.send(renamed.id, 'Do the laundry');
  assert.equal(find(renamed.id).name, 'Mine');

  const chosen = path.join(dir, 'my-project');
  mkdirSync(chosen);
  const own = await engine.create({ cwd: chosen });
  engine.send(own.id, 'Fix the tests');
  assert.equal(find(own.id).name, 'Fix the tests');
  assert.equal(find(own.id).cwd, chosen);
});

test('it is known since when a turn and what it does now are going on', async () => {
  const { engine, runs } = setup();
  const agent = () => engine.list()[0];
  const before = Date.now();
  await engine.create({ prompt: 'Go' });
  const { busySince, activitySince } = agent();
  assert.ok(busySince >= before && activitySince >= before);
  await tick(15);
  runs[0].say(says('m1', { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'a.md' } }));
  await tick();
  assert.equal(agent().busySince, busySince);
  assert.ok(agent().activitySince > activitySince);
  runs[0].say(ok);
  await tick();
  assert.deepEqual([agent().busySince, agent().activitySince], [0, 0]);
  engine.shutdown();
  assert.deepEqual([0, 9_900, 760_000, 3_725_000, -5].map(ticking), ['0:00', '0:09', '12:40', '1:02:05', '0:00']);
});

test('Claude starts while a message is being written, and gets it when it is sent', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'eh-test-'));
  const { engine, runs } = setup({ dir, makeFolder: async (name) => path.join(dir, name) });
  mkdirSync(path.join(dir, 'Essay'));
  const { id } = await engine.create({ name: 'Essay' });
  engine.prepare(id);
  engine.prepare(id);
  assert.equal(runs.length, 1);
  await tick();
  assert.deepEqual(runs[0].received, []);
  assert.equal(engine.list()[0].status, 'idle');
  await engine.send(id, 'Write it');
  await tick();
  assert.equal(runs.length, 1);
  assert.deepEqual(runs[0].received, ['Write it']);
  engine.shutdown();
});

test('Claude does not start early for a chat whose folder can still get another name, or has none', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'eh-test-'));
  const { engine, runs } = setup({ dir, makeFolder: async (name) => path.join(dir, name) });
  mkdirSync(path.join(dir, 'New agent'));
  const { id } = await engine.create({});
  engine.prepare(id);
  const other = await engine.create({ name: 'Gone' });
  engine.prepare(other.id);
  assert.equal(runs.length, 0);
  engine.shutdown();
});
