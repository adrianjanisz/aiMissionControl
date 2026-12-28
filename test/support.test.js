import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { agentEnv } from '../src/main/claude.js';
import { describeTool, nearPath, requestDetail, resultText } from '../src/main/describe.js';
import { contentPolicy, resolveRequest } from '../src/main/files.js';
import { folderName, makeFolder } from '../src/main/folders.js';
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
