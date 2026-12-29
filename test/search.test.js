// Finding words in a chat, away from the page.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFinder, fold, places, wanted } from '../src/renderer/ui/find.js';
import { textBlocks } from '../src/renderer/ui/markdown.js';

const user = (id, text) => ({ id, kind: 'user', text });
const reply = (id, text) => ({ id, kind: 'assistant', text });
const step = (id, more) => ({ id, kind: 'tool', tool: 'Bash', title: 'Running tests', detail: 'npm test', status: 'ok', output: '', ...more });

test('case, accents and curly quotes make no difference', () => {
  const same = (a, b) => assert.equal(fold(a).text, fold(b).text);
  same('Naïve CAFÉ', 'naive cafe');
  same('Zürich', 'Zu\u0308rich'); // one letter, or a letter and its dots
  same('don’t “do” it', 'don\'t "do" it');
  same('ΣΟΦΟΣ σοφός', 'σοφοσ σοφος');
  same('two\nlines\tand\u00a0more', 'two lines and more');
  assert.equal(fold('한국어 日本 🙂').text, '한국어 日本 🙂');
  assert.equal(wanted('  Café '), 'cafe');
});

test('a place in the compared text leads back to the original', () => {
  const text = 'a Zu\u0308rich ❤️ Cafe\u0301 🙂 end';
  const { text: folded, at } = fold(text);
  const original = (word) => {
    const [from] = places(folded, word);
    return text.slice(at[from], at[from + word.length]);
  };
  assert.equal(original('zurich'), 'Zu\u0308rich');
  assert.equal(original('cafe'), 'Cafe\u0301');
  assert.equal(original('🙂 end'), '🙂 end');
  assert.equal(fold('Zürich, “ok”').at, null); // nothing moved
  assert.deepEqual(places('aaaa', 'aa'), [0, 2]);
});

test('a message is searched as it looks, not as it was typed', () => {
  assert.deepEqual(textBlocks('# Big **news**\n\nSee [the site](https://a.b/hidden) and `npm test`\n\n- one\n- two\n  - three\n\n> said\n\n| a | b |\n|---|---|\n| 1 | **2** |\n\n```js\nlet x;\nx++;\n```'), [
    'Big news', 'See the site and npm test', 'one', 'two', 'three', 'said', 'a', 'b', '1', '2', 'let x;\nx++;',
  ]);
  assert.deepEqual(textBlocks('one<br>two <b>bold</b> <i-am-text> ![A cat](x.png)'), ['one two bold <i-am-text> A cat']);
  assert.deepEqual(textBlocks(''), []);
});

test('everything that can be read is found, and nothing across two pieces', () => {
  const finder = createFinder();
  const count = (item, query) => (finder.look(query), finder.count(item));
  const item = step('1', { title: 'Editing essay.md', detail: 'docs/essay.md', output: 'The essay was saved' });
  assert.equal(count(item, 'ESSAY'), 3);
  assert.equal(count(item, 'docs/'), 1);
  assert.equal(count(item, 'md the'), 0);
  assert.equal(count(step('1', { title: 'Reading a.md', detail: 'a.md' }), 'a.md'), 1); // the detail is not shown twice
  assert.equal(count(reply('2', 'one **two** three\n\nfour'), 'two three'), 1);
  assert.equal(count(reply('2', 'one\n\nfour'), 'one four'), 0);
  assert.equal(count(user('3', 'first line\nsecond'), 'line second'), 1);
  assert.equal(count({ id: '4', kind: 'notice', text: 'Stopped' }, 'stopped'), 0);
  assert.equal(count(user('3', 'anything'), '   '), 0);
});

test('going round, and the place that is shown stays when messages come in', () => {
  const finder = createFinder();
  let items = [user('a', 'fox fox'), reply('b', 'nothing'), step('c', { output: 'a fox' }), user('d', 'no')];
  assert.equal(finder.look('fox'), true);
  assert.equal(finder.look(' FOX '), false);
  assert.deepEqual(finder.near(items, 'd'), { id: 'c', n: 0 });
  assert.deepEqual(finder.near(items, 'b'), { id: 'a', n: 1 });
  assert.deepEqual(finder.near(items.slice(1), 'b'), { id: 'c', n: 0 }); // nothing above it, so the next one down
  let spot = { id: 'a', n: 0 };
  const way = [];
  for (let k = 0; k < 4; k++) way.push(finder.tally(items, (spot = finder.step(items, spot, 1))).number);
  assert.deepEqual(way, [2, 3, 1, 2]);
  assert.deepEqual(finder.step(items, { id: 'a', n: 0 }, -1), { id: 'c', n: 0 });

  spot = { id: 'c', n: 0 };
  assert.deepEqual(finder.tally(items, spot), { total: 3, number: 3 });
  items = [user('0', 'an older fox'), ...items, reply('e', 'fox')];
  assert.deepEqual(finder.tally(items, spot), { total: 5, number: 4 });
  items = items.map((item) => (item.id === 'e' ? reply('e', 'fox fox') : item)); // it is still being written
  assert.deepEqual(finder.tally(items, spot), { total: 6, number: 4 });
  assert.deepEqual(finder.tally(items, { id: 'gone', n: 0 }), { total: 6, number: 0 });
  assert.equal(finder.step(items, { id: 'gone', n: 0 }, 1), null);

  finder.look('only here');
  const one = [user('x', 'only here')];
  assert.deepEqual(finder.step(one, { id: 'x', n: 0 }, 1), { id: 'x', n: 0 });
  finder.look('nowhere');
  assert.equal(finder.near(one, 'x'), null);
});
