// What an edit did to a file, for the page.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { changeAsked, changeMade, compare } from '../src/main/changes.js';
import { ClaudeChats } from '../src/main/chats.js';
import { Engine } from '../src/main/engine.js';
import { itemsFromRows } from '../src/main/history.js';
import { Saves } from '../src/main/saves.js';
import { hasOutput } from '../src/renderer/ui/find.js';
import { fakeClaude, ok, says, tick } from './fakes.js';

const drawn = (lines) => lines.map((line) => line.kind + line.text);
const patch = (...lines) => ({ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines });

test('two texts, line by line', () => {
  assert.deepEqual(drawn(compare('a\nb\nc\nd', 'a\nc\nx\nd')), [' a', '-b', ' c', '+x', ' d']);
  assert.deepEqual(drawn(compare('a', 'b')), ['-a', '+b']);
  assert.deepEqual(drawn(compare('', 'new\n')), ['+new']);
  assert.deepEqual(drawn(compare('one\r\ntwo\r\n', 'one\ntwo\n')), [' one', ' two']);
  assert.deepEqual(drawn(compare('a\n\nb', 'a\n\n\nb')), [' a', ' ', '+', ' b']);
  // The same line at both ends is only used once.
  assert.deepEqual(drawn(compare('a\na', 'a')), [' a', '-a']);
});

test('an edit shows a few lines around each change', () => {
  const lines = Array.from({ length: 30 }, (_, n) => `line ${n}`);
  const after = lines.with(5, 'five').with(25, 'twenty-five');
  const change = changeAsked('Edit', { old_string: lines.join('\n'), new_string: after.join('\n') });
  assert.deepEqual([change.added, change.removed], [2, 2]);
  assert.deepEqual(drawn(change.lines), [
    ' line 2', ' line 3', ' line 4', '-line 5', '+five', ' line 6', ' line 7', ' line 8', '…',
    ' line 22', ' line 23', ' line 24', '-line 25', '+twenty-five', ' line 26', ' line 27', ' line 28',
  ]);
  const two = changeAsked('MultiEdit', { edits: [{ old_string: 'a', new_string: 'b' }, { old_string: 'c', new_string: '' }] });
  assert.deepEqual([two.added, two.removed, ...drawn(two.lines)], [1, 2, '-a', '+b', '…', '-c']);
  assert.equal(changeAsked('Edit', { old_string: 'a', new_string: 'a' }), undefined);
  assert.equal(changeAsked('Edit', undefined), undefined);
  assert.equal(changeAsked('Bash', { command: 'rm x' }), undefined);
  assert.equal(changeAsked('Write', { content: 'a\nb' }), undefined); // what was there before is not known yet
  assert.deepEqual(drawn(changeAsked('NotebookEdit', { edit_mode: 'insert', new_source: 'x = 1' }).lines), ['+x = 1']);
});

test('the result says what really happened', () => {
  const change = changeMade({ structuredPatch: [patch(' a', '-b\r', '+c\r', '\\ No newline at end of file'), patch('+z')] });
  assert.deepEqual([change.added, change.removed, ...drawn(change.lines)], [2, 1, ' a', '-b', '+c', '…', '+z']);
  assert.deepEqual(drawn(changeMade({ type: 'create', content: 'one\n\ntwo\n', structuredPatch: [] }).lines), ['+one', '+', '+two']);
  assert.deepEqual(drawn(changeMade({ old_source: 'x\ny', new_source: 'x\nz', edit_mode: 'replace' }).lines), [' x', '-y', '+z']);
  assert.deepEqual(drawn(changeMade({ old_source: 'x', new_source: '', edit_mode: 'delete' }).lines), ['-x']);
  for (const nothing of [undefined, null, 'Error: no such file', { stdout: 'ok' }, { type: 'create', content: '' }, { structuredPatch: [] }]) assert.equal(changeMade(nothing), undefined);
});

test('a very large change is cut, and its numbers stay true', () => {
  const many = changeMade({ type: 'create', content: 'x\n'.repeat(5000) });
  assert.deepEqual([many.added, many.lines.length, many.lines.at(-1)], [5000, 401, { kind: '…', text: '4,600 more lines, not shown here' }]);
  const wide = changeMade({ type: 'create', content: `${'y'.repeat(100_000)}\n`.repeat(60) });
  assert.equal(wide.lines[0].text.length, 501);
  assert.ok(JSON.stringify(wide).length < 25_000);
  // Too different and too long to compare: all of the old one, then all of the new one, and at once.
  const started = performance.now();
  const text = (letter) => Array.from({ length: 6000 }, (_, n) => `${letter}${n}`).join('\n');
  const all = changeAsked('Edit', { old_string: text('a'), new_string: text('b') });
  assert.deepEqual([all.added, all.removed], [6000, 6000]);
  assert.ok(performance.now() - started < 500);
});

// ---- Saved chats ----

const at = (second) => new Date(Date.UTC(2026, 0, 1, 0, 0, second)).toISOString();
const row = (type, content, second, extra = {}) => ({ type, uuid: `r${second}`, message: { content }, parent_tool_use_id: null, timestamp: at(second), ...extra });
const call = (id, name, input, second) => row('assistant', [{ type: 'tool_use', id, name, input }], second);
const result = (id, second, extra, more = {}) => row('user', [{ type: 'tool_result', tool_use_id: id, content: 'done', ...more }], second, extra);

test('a saved chat has the change that was made, or else the one that was asked for', () => {
  const edit = { file_path: 'a.md', old_string: 'a', new_string: 'b' };
  const made = changeMade({ structuredPatch: [patch(' near', '-a', '+b')] });
  const changes = (rows, more) => itemsFromRows(rows, more).map((item) => item.change && drawn(item.change.lines));
  assert.deepEqual(changes([call('1', 'Edit', edit, 1), result('1', 2, { change: made })]), [[' near', '-a', '+b']]);
  assert.deepEqual(changes([call('1', 'Edit', edit, 1), result('1', 2)]), [['-a', '+b']]);
  assert.deepEqual(changes([call('1', 'Edit', edit, 1)], { running: true }), [['-a', '+b']]);
  assert.deepEqual(changes([call('1', 'Edit', edit, 1)]), [undefined]); // cut off, so nothing is certain
  const [failed] = itemsFromRows([call('1', 'Edit', edit, 1), result('1', 2, {}, { is_error: true })]);
  assert.deepEqual([failed.status, failed.change], ['error', undefined]);
});

test('the changes come from the file of the chat, because the SDK leaves them out', async () => {
  const home = mkdtempSync(path.join(tmpdir(), 'eh-changes-'));
  mkdirSync(path.join(home, 'projects', 'one'), { recursive: true });
  const rows = [
    result('old', 1), row('user', 'Summary', 2, { isCompactSummary: true, timestamp: at(1) }),
    result('new', 3), result('made', 4), result('failed', 5, {}, { is_error: true }), row('user', 'He said "structuredPatch":[', 6),
  ];
  const results = {
    r1: { structuredPatch: [patch('+not needed any more')] }, r3: { structuredPatch: [patch('-a', '+b')], originalFile: 'a' },
    r4: { type: 'create', content: 'all new', structuredPatch: [] }, r5: 'Error: "structuredPatch":[',
  };
  writeFileSync(path.join(home, 'projects', 'one', 'chat.jsonl'), rows.map((entry) => `${JSON.stringify({ ...entry, toolUseResult: results[entry.uuid] })}\n`).join(''));
  const sdk = { getSessionMessages: async () => structuredClone(rows.slice(1)) };
  const read = await new ClaudeChats({ sdk, home }).read('chat', '.');
  assert.deepEqual(read.map((entry) => entry.change && drawn(entry.change.lines)), [undefined, ['-a', '+b'], ['+all new'], undefined, undefined]);
  // Without the file there is still the chat.
  assert.equal((await new ClaudeChats({ sdk, home: path.join(home, 'nowhere') }).read('chat', '.')).length, 5);
});

// ---- Live ----

test('a live step has its change while it runs, and the real one after', async () => {
  const claude = fakeClaude();
  const folder = mkdtempSync(path.join(tmpdir(), 'eh-changes-'));
  const engine = new Engine({ query: claude.query, saves: new Saves(folder), makeFolder: async () => folder });
  const { id } = await engine.create({ prompt: 'Go' });
  const [run] = claude.runs;
  const use = (toolId, name, input) => run.say(says(`m${toolId}`, { type: 'tool_use', id: toolId, name, input }));
  const answer = (toolId, tool_use_result, more) =>
    run.say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: toolId, content: 'The file a.md has been updated.', ...more }] }, tool_use_result });
  const step = (toolId) => engine.transcript(id).find((item) => item.id === toolId);

  use('1', 'Edit', { file_path: 'a.md', old_string: 'a', new_string: 'b' });
  await tick();
  assert.deepEqual([step('1').status, ...drawn(step('1').change.lines)], ['running', '-a', '+b']);
  answer('1', { structuredPatch: [patch(' # Title', '-a', '+b')] });
  use('2', 'Write', { file_path: 'b.md', content: 'new' });
  await tick();
  assert.deepEqual(drawn(step('1').change.lines), [' # Title', '-a', '+b']);
  assert.equal(step('2').change, undefined);
  answer('2', { type: 'create', content: 'new', structuredPatch: [] });
  use('3', 'Edit', { file_path: 'c.md', old_string: 'a', new_string: 'b' });
  answer('3', 'Error: not found', { is_error: true });
  use('4', 'Edit', { file_path: 'c.md', old_string: 'a', new_string: 'b' });
  await tick();
  assert.deepEqual([step('2').change.added, step('3').status, step('3').change], [1, 'error', undefined]);
  await engine.interrupt(id);
  run.say(ok);
  await tick();
  assert.deepEqual([step('4').status, step('4').change], ['error', undefined]);
  assert.equal(hasOutput(step('1')), false); // the lines say it better
  assert.equal(hasOutput({ ...step('1'), change: undefined }), true);
  engine.shutdown();
});
