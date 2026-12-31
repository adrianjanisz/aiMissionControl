import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { ClaudeChats, busiest, paced, plain } from '../src/main/chats.js';
import { ClaudeApp, appData } from '../src/main/claude-app.js';
import { itemsFromRows, lastTime, rowsAfter } from '../src/main/history.js';

const at = (second) => new Date(Date.UTC(2026, 0, 1, 12, 0, second)).toISOString();
const row = (type, content, second, extra = {}) => ({
  type, uuid: `${type}-${second}`, message: { role: type, content }, parent_tool_use_id: null, timestamp: at(second), ...extra,
});

test('a saved chat becomes the items the page shows', () => {
  const rows = [
    row('user', 'Fix the slip app', 1),
    row('assistant', [{ type: 'thinking', thinking: 'secret' }], 2),
    row('assistant', [{ type: 'text', text: 'On it.' }], 3),
    row('assistant', [{ type: 'tool_use', id: 't1', name: 'Edit', input: { file_path: 'C:\\app\\slip.js' } }], 4),
    row('user', [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'saved' }] }], 5),
    row('assistant', [{ type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'npm test' } }], 6),
  ];
  const items = itemsFromRows(rows, { cwd: 'C:\\app' });
  assert.deepEqual(items.map((item) => [item.kind, item.text ?? item.detail, item.status]), [
    ['user', 'Fix the slip app', undefined],
    ['assistant', 'On it.', undefined],
    ['tool', 'slip.js', 'ok'],
    ['tool', 'npm test', 'error'], // cut off
  ]);
  assert.equal(items[2].output, 'saved');
  assert.equal(items[0].at, Date.parse(at(1)));
  assert.equal(itemsFromRows(rows, { running: true }).at(-1).status, 'running');
});

test('only your own words are left of what the Claude app wraps around them', () => {
  const said = (content, extra) => itemsFromRows([row('user', content, 1, extra)]).map((item) => item.text);
  assert.deepEqual(said('Hello<system-reminder>\nnot for you\n</system-reminder>'), ['Hello']);
  assert.deepEqual(said('<system-reminder>only this</system-reminder>'), []);
  assert.deepEqual(said('Look: <pasted_content id="a1">\nline 1\n</pasted_content>'), ['Look: line 1']);
  assert.deepEqual(said('<command-name>/compact</command-name>\n<command-message>compact</command-message>\n<command-args>short</command-args>'), ['/compact short']);
  assert.deepEqual(said([{ type: 'image', source: {} }, { type: 'text', text: 'What is this?' }]), ['[Picture]\n\nWhat is this?']);
  assert.deepEqual(said('A task ended', { origin: { kind: 'task-notification' } }), []);
  assert.deepEqual(said('wrapped', { is_meta: true }), []);
  assert.deepEqual(said('wrapped', { is_meta: true, origin: { kind: 'peer', body: 'Hi there' } }), ['From another chat: Hi there']);
  // Text that only looks like a tag is yours.
  assert.deepEqual(said('Why is <div> not closed?'), ['Why is <div> not closed?']);
});

test('the newest part of a chat fits onto what is already shown', () => {
  const rows = [
    row('user', 'This session is being continued', 1, { isCompactSummary: true, is_meta: true }),
    row('assistant', [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'a.md' } }], 2),
    row('user', [{ type: 'tool_result', tool_use_id: 't1', content: 'text' }], 3),
    row('user', '[Request interrupted by user]', 4),
  ];
  assert.deepEqual(itemsFromRows(rows).map((item) => item.kind), ['notice', 'tool', 'notice']);
  assert.equal(lastTime(rows), Date.parse(at(4)));
  const step = itemsFromRows(rows.slice(1, 2), { running: true })[0];
  const newer = rowsAfter(rows, Date.parse(at(2)));
  const items = itemsFromRows(newer, { known: (id) => (id === 't1' ? step : undefined), whole: false });
  assert.deepEqual(items.map((item) => [item.id, item.status, item.output]), [['t1', 'ok', 'text']]);
});

test('chats are listed with their folder, also when the SDK does not know it', async () => {
  const home = mkdtempSync(path.join(tmpdir(), 'eh-chats-'));
  mkdirSync(path.join(home, 'projects', 'other'), { recursive: true });
  mkdirSync(path.join(home, 'projects', 'slip'));
  writeFileSync(path.join(home, 'projects', 'slip', 'b.jsonl'), `{"big":"picture"}\n${JSON.stringify({ cwd: 'C:\\my "app"' })}\n`);
  const all = [
    { sessionId: 'a', summary: 'Guess', customTitle: 'Real title', cwd: 'C:\\one', createdAt: 5, lastModified: 9 },
    { sessionId: 'b', summary: 'Guess', lastModified: 8 },
    { sessionId: 'c', summary: 'No folder anywhere', lastModified: 7 },
  ];
  const sdk = { listSessions: async (options) => (options?.includeProgrammatic === false ? all.slice(0, 1) : all) };
  const chats = new ClaudeChats({ sdk, home });
  assert.deepEqual(await chats.list(), [
    { id: 'a', title: 'Real title', cwd: 'C:\\one', mode: '', model: '', effort: '', createdAt: 5, updatedAt: 9, usedAt: 0, archived: false, byPerson: true, listed: null, before: [] },
    { id: 'b', title: 'Guess', cwd: 'C:\\my "app"', mode: '', model: '', effort: '', createdAt: 8, updatedAt: 8, usedAt: 0, archived: false, byPerson: false, listed: null, before: [] },
  ]);
});

test('only a real chat id is ever handed to another program', async () => {
  const chats = new ClaudeChats({ sdk: {}, claude: 'nothing', env: {}, home: '' });
  await assert.rejects(chats.handOver('--help & calc', 'C:\\'), /no valid id/);
  assert.equal(plain('\u001b[2J\u001b[1;1H\u001b]0;title\u0007\u001b[31mNot  signed in\u001b[0m\r\n'), 'Not signed in');
});

test('a chat that is open in two places counts as the busiest one', () => {
  const rows = (...all) => all.map((status) => ({ sessionId: 'a', status }));
  assert.equal(busiest(rows('busy', 'idle')).get('a'), 'busy');
  assert.equal(busiest(rows('idle', 'waiting', 'idle')).get('a'), 'waiting');
  assert.equal(busiest(rows('idle')).get('a'), 'idle');
  assert.equal(busiest([]).has('a'), false);
});

test('a busy folder causes one look at a time, and never misses the last change', async () => {
  let looks = 0;
  const look = paced(async () => void looks++, 20);
  for (let n = 0; n < 50; n++) look();
  await new Promise((done) => setTimeout(done, 5));
  assert.equal(looks, 1);
  await new Promise((done) => setTimeout(done, 120));
  assert.equal(looks, 2);
});

/** A Claude app with an empty list. put() writes one of its files. */
function claudeApp() {
  const data = mkdtempSync(path.join(tmpdir(), 'eh-app-'));
  const folder = path.join(data, 'Claude-Data', 'claude_x', 'claude-code-sessions', 'account', 'org');
  mkdirSync(folder, { recursive: true });
  const put = (name, entry) => writeFileSync(path.join(folder, name), typeof entry === 'string' ? entry : JSON.stringify(entry));
  return { data, put, app: new ClaudeApp(() => appData({ LOCALAPPDATA: data, APPDATA: path.join(data, 'none') })) };
}

test('the Claude app says which chats it lists, which are archived and which are older copies', async () => {
  const { data, put, app } = claudeApp();
  assert.equal(await app.chats(), null); // nothing there: not known
  put('local_1.json', { cliSessionId: 'b', title: 'Slip app', model: '--resume', priorCliSessionIds: ['a'] });
  put('local_2.json', { cliSessionId: 'c', title: 'Old', permissionMode: 'auto', model: 'claude-opus-5-5', effort: 'xhigh', createdAt: 77, isArchived: true });
  put('local_3.json', { title: 'Nothing said yet' });
  put('scheduled-tasks.json', '{');
  const all = ['a', 'b', 'c', 'd'].map((id) => ({ sessionId: id, summary: `First words of ${id}`, cwd: 'C:\\one', createdAt: 1, lastModified: 2 }));
  const chats = new ClaudeChats({ sdk: { listSessions: async () => all }, home: data, app });
  const brief = async () => (await chats.list()).map((chat) => [chat.id, chat.title, chat.listed, chat.archived, chat.before]);
  assert.deepEqual(await brief(), [
    ['b', 'Slip app', true, false, ['a']],
    ['c', 'Old', true, true, []],
    ['d', 'First words of d', false, false, []],
  ]);
  assert.deepEqual((await chats.list()).map((chat) => [chat.createdAt, chat.mode, chat.model, chat.effort]), [[1, '', '', ''], [77, 'auto', 'claude-opus-5-5', 'xhigh'], [1, '', '', '']]);
  put('local_1.json', '{"half":'); // being written right now
  assert.equal(await app.chats(), null);
  put('local_1.json', { cliSessionId: 'b', title: 'Renamed', priorCliSessionIds: ['a'] });
  assert.equal((await brief())[0][1], 'Renamed');
});

test('a side chat is left out until it is moved out of the chat it was opened from', async () => {
  const { data, put, app } = claudeApp();
  const side = { cliSessionId: 'b', title: 'Side chat', spawnedFrom: { sessionId: 'local_1', sideSession: true, btw: true } };
  put('local_1.json', { cliSessionId: 'a', title: 'Matchups' });
  put('local_2.json', side);
  put('local_3.json', { cliSessionId: 'c', title: 'Own task', spawnedFrom: { sessionId: 'local_1', sideSession: true } });
  const all = ['a', 'b', 'c'].map((id) => ({ sessionId: id, cwd: 'C:\\one', createdAt: 1, lastModified: 2 }));
  const chats = new ClaudeChats({ sdk: { listSessions: async () => all }, home: data, app });
  const titles = async () => (await chats.list()).map((chat) => chat.title);
  assert.deepEqual(await titles(), ['Matchups', 'Own task']);
  put('local_2.json', { ...side, lineageDetached: true });
  assert.deepEqual(await titles(), ['Matchups', 'Side chat', 'Own task']);
});
