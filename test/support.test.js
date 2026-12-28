import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { agentEnv } from '../src/main/claude.js';
import { describeTool, nearPath, requestDetail, resultText } from '../src/main/describe.js';
import { byteRange, contentPolicy, resolveRequest } from '../src/main/files.js';
import { folderName, makeFolder } from '../src/main/folders.js';
import { adoptFolder } from '../src/main/moving.js';
import { Music } from '../src/main/music.js';
import { Saves } from '../src/main/saves.js';

const temp = () => mkdtempSync(path.join(tmpdir(), 'eh-test-'));

test('the page can only load its own files and the listed packages', () => {
  assert.ok(resolveRequest('/').endsWith('index.html'));
  assert.ok(resolveRequest('/vendor/three/build/three.module.js'));
  for (const bad of ['/../main/main.js', '/..%2fmain%2fmain.js', '/%2e%2e/%2e%2e/package.json', '/vendor/electron/index.js',
    '/vendor/three/../../package.json', '/vendor/constructor/x', '/..%5c..%5cpackage.json', '/%zz', '/C:/Windows/win.ini']) {
    assert.equal(resolveRequest(bad), null, bad);
  }
});

test('the speech model is only served from its own folder', () => {
  assert.equal(resolveRequest('/speech/config.json'), null);
  const dir = path.join(tmpdir(), 'eh-speech');
  assert.equal(resolveRequest('/speech/onnx/a.onnx', dir), path.join(dir, 'onnx', 'a.onnx'));
  assert.equal(resolveRequest('/speech/../agents/agents.json', dir), null);
  assert.equal(resolveRequest('/speech/..%5cagents%5cagents.json', dir), null);
});

test('only the import map is allowed inline', () => {
  const policy = contentPolicy('<script type="importmap">{}</script><script>alert(1)</script>');
  assert.equal(policy.match(/sha256-/g).length, 1);
  assert.ok(!/'unsafe-eval'/.test(policy));
  assert.ok(!/script-src[^;]*'unsafe-inline'/.test(policy));
});

test('folder names are safe on Windows', () => {
  assert.equal(folderName('Essay: draft 1/2?'), 'Essay draft 1 2');
  assert.equal(folderName('con'), 'Agent con');
  assert.equal(folderName('..'), 'Agent');
  assert.equal(folderName('Trip to Kraków...'), 'Trip to Kraków');
});

test('a new folder never reuses one that exists', async () => {
  const parent = temp();
  assert.equal(await makeFolder(parent, 'Essay'), path.join(parent, 'Essay'));
  assert.equal(await makeFolder(parent, 'Essay'), path.join(parent, 'Essay 2'));
});

test('tool calls read like plain words', () => {
  const cwd = 'C:\\agents\\Essay';
  assert.equal(describeTool('Edit', { file_path: 'C:\\agents\\Essay\\src\\a.md' }, cwd).detail, 'src\\a.md');
  assert.equal(nearPath('C:\\other\\a.md', cwd), 'C:\\other\\a.md');
  assert.equal(nearPath('C:\\agents\\Essay2\\a.md', cwd), 'C:\\agents\\Essay2\\a.md');
  assert.equal(describeTool('mcp__drive__search', {}).doing, 'Using drive: search');
  assert.equal(describeTool('WebFetch', { url: 'not a url' }).doing, 'Reading a page');
});

test('an approval shows everything it would do', () => {
  const long = 'x'.repeat(50_000);
  assert.ok(requestDetail('Bash', { command: long }).endsWith(long));
  assert.ok(requestDetail('Write', { file_path: 'C:\\a.txt', content: long }).includes(long));
  assert.ok(requestDetail('Edit', { file_path: 'C:\\a.txt', old_string: 'one', new_string: 'two' }).includes('- one\n+ two'));
  assert.ok(requestDetail('mcp__mail__send', { to: 'sam' }).includes('"to": "sam"'));
  assert.ok(resultText(long, 100).length < 200);
});

test("another Claude session's identity is not passed on", () => {
  const env = agentEnv({ CLAUDECODE: '1', CLAUDE_CODE_X: 'x', ANTHROPIC_BASE_URL: 'x', PATH: 'p', ELECTRON_RUN_AS_NODE: '1' });
  assert.deepEqual(env, { PATH: 'p' });
  assert.deepEqual(agentEnv({ ANTHROPIC_API_KEY: 'k', PATH: 'p' }), { ANTHROPIC_API_KEY: 'k', PATH: 'p' });
});

test('a damaged save is kept, not overwritten', () => {
  const dir = temp();
  const saves = new Saves(dir);
  writeFileSync(path.join(dir, 'agents.json'), '[{"id": "a"');
  assert.deepEqual(saves.loadAgents(), []);
  saves.saveAgents(() => []);
  saves.flush();
  assert.ok(readdirSync(dir).some((file) => file.startsWith('agents.json.damaged-')));
});

test('a player gets exactly the bytes it asks for', () => {
  assert.deepEqual(byteRange('bytes=0-', 100), { start: 0, end: 99 });
  assert.deepEqual(byteRange('bytes=10-19', 100), { start: 10, end: 19 });
  assert.deepEqual(byteRange('bytes=90-500', 100), { start: 90, end: 99 });
  for (const other of [null, '', 'bytes=100-', 'bytes=5-2', 'bytes=-5', 'bytes=0-1,4-5']) assert.equal(byteRange(other, 100), null, other);
});

test('the chosen song is remembered, and forgotten only while its file is gone', () => {
  const dir = temp();
  const file = path.join(dir, 'data', 'music.json');
  const song = path.join(dir, 'My song.v2.mp3');
  writeFileSync(song, 'x');
  assert.deepEqual(new Music(file).current, { song: '', own: false });

  new Music(file).choose(song);
  const music = new Music(file);
  assert.deepEqual(music.current, { song: 'My song.v2', own: true });
  assert.equal(music.song, song);
  music.use(false);
  assert.deepEqual(new Music(file).current, { song: 'My song.v2', own: false });
  music.use(true);

  rmSync(song);
  assert.deepEqual(music.current, { song: '', own: false });
  assert.equal(music.song, '');
  writeFileSync(song, 'x');
  assert.deepEqual(music.current, { song: 'My song.v2', own: true });

  writeFileSync(file, 'not json');
  assert.deepEqual(new Music(file).current, { song: '', own: false });
});

test('data saved under the old name moves along once, and never over newer data', () => {
  const dir = temp();
  const [old, current] = ['old', 'new'].map((name) => path.join(dir, name));
  assert.equal(adoptFolder(old, current), current); // nothing to bring along
  assert.ok(!existsSync(current));

  mkdirSync(old);
  writeFileSync(path.join(old, 'chat.json'), 'first');
  assert.equal(adoptFolder(old, current), current);
  assert.equal(readFileSync(path.join(current, 'chat.json'), 'utf8'), 'first');
  assert.ok(!existsSync(old));

  mkdirSync(old);
  writeFileSync(path.join(old, 'chat.json'), 'second');
  assert.equal(adoptFolder(old, current), current);
  assert.equal(readFileSync(path.join(current, 'chat.json'), 'utf8'), 'first');
  assert.ok(existsSync(old));
});
