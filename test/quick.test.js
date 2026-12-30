// Ctrl+K: which chats fit what was typed, and in which order.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rankChats } from '../src/renderer/ui/quick-rank.js';

let time = 1000;
const chat = (name, more) => ({ id: name, name, cwd: `C:\\Users\\you\\Documents\\${name}`, usedAt: --time, createdAt: 1, ...more });
const names = (chats, query) => rankChats(chats, query).map(({ name }) => name);

test('without a word it is a list by when they were last used, with the hidden ones at the end', () => {
  const chats = [
    chat('Old', { usedAt: 10 }),
    chat('Hidden new', { usedAt: 90, hidden: true }),
    chat('New', { usedAt: 50 }),
    chat('Empty, made last', { usedAt: 0, createdAt: 70 }),
    chat('Hidden old', { usedAt: 5, hidden: true }),
  ];
  for (const query of ['', '  ']) assert.deepEqual(names(chats, query), ['Empty, made last', 'New', 'Old', 'Hidden new', 'Hidden old']);
  assert.equal(chats[0].name, 'Old'); // the list that was given stays as it is
});

test('letters in order are enough, and what fits better comes first', () => {
  const chats = [chat('Read last season'), chat('Discord bot'), chat('Chem lab report'), chat('Fantasy football matchup analysis'), chat('Slip app')];
  assert.deepEqual(names(chats, 'ffm'), ['Fantasy football matchup analysis']);
  assert.deepEqual(names(chats, 'fotball'), ['Fantasy football matchup analysis']); // a letter was missed
  assert.deepEqual(names(chats, 'dbot'), ['Discord bot']);
  assert.deepEqual(names(chats, 'tob'), []); // the wrong way round
  assert.deepEqual(names(chats, 'zzz'), []);
  assert.deepEqual(names(chats, 'chem report x'), []);
});

test('the beginning of a word counts more than its middle, and a piece of a word more than letters here and there', () => {
  const chats = [chat('Contest rules'), chat('The big sheet'), chat('Fix the tests'), chat('Test the model')];
  assert.deepEqual(names(chats, 'test'), ['Test the model', 'Fix the tests', 'Contest rules']); // "The big sheet" is only noise
  assert.deepEqual(names([chat('Notes for later'), chat('NFL model')], 'nfl'), ['NFL model', 'Notes for later']);
});

test('case, accents and the order of the words do not matter', () => {
  const chats = [chat('Trip to Kraków'), chat('Straße zählen'), chat('Karambit skins')];
  assert.deepEqual(names(chats, 'krakow'), ['Trip to Kraków']);
  assert.deepEqual(names(chats, 'KRAKÓW trip'), ['Trip to Kraków']);
  assert.deepEqual(names(chats, 'zahl'), ['Straße zählen']);
  assert.deepEqual(names(chats, ' karam   skin '), ['Karambit skins']);
});

test('the folder is found too, but the name comes first', () => {
  const chats = [
    chat('Read last season', { cwd: 'C:\\code\\nfl-algorithms' }),
    chat('NFL tweaks', { cwd: 'C:\\code\\model' }),
    chat('Skins', { cwd: 'C:\\nfl\\petrykGame' }),
    chat('Other', { cwd: 'C:\\code\\other' }),
  ];
  assert.deepEqual(names(chats, 'nfl'), ['NFL tweaks', 'Read last season']); // only the last part of the path
  assert.deepEqual(names(chats, 'nfl season'), ['Read last season']);
  assert.deepEqual(names(chats, 'pg'), ['Skins']);
  assert.deepEqual(names([chat('', { cwd: '' }), ...chats], 'other'), ['Other']);
});

test('equally good ones come by when they were last used, and a hidden one only after all others', () => {
  const chats = [chat('Essay 1', { usedAt: 10 }), chat('Essay 2', { usedAt: 30 }), chat('Essay', { usedAt: 90, hidden: true }), chat('My essay', { usedAt: 80 })];
  assert.deepEqual(names(chats, 'essay'), ['Essay 2', 'Essay 1', 'My essay', 'Essay']);
});

test('a thousand chats are no reason to wait', () => {
  const many = Array.from({ length: 1000 }, (_, n) => chat(`Fantasy football matchup analysis for the late season games ${n}`));
  const start = performance.now();
  assert.equal(rankChats(many, 'fantasy season').length, 1000);
  assert.ok(performance.now() - start < 400);
});
