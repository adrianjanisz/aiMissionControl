import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createEar, isTurn } from '../src/renderer/ui/sounds-rules.js';
import { KINDS, RATE, render } from '../src/renderer/ui/sounds-score.js';

// ---- How they sound ----

const sounds = Object.fromEntries(KINDS.map((kind) => [kind, render(kind)]));
const peak = (sides) => Math.max(...sides.map((side) => side.reduce((most, value) => Math.max(most, Math.abs(value)), 0)));

/** Loudness of a stretch, in seconds. */
function loudness(sides, from, to) {
  const parts = sides.map((side) => side.subarray(from * RATE, to * RATE));
  return Math.sqrt(parts.reduce((sum, part) => sum + part.reduce((all, value) => all + value * value, 0) / part.length, 0));
}

test('there is a sound for each thing worth hearing, short and well below full level', () => {
  assert.deepEqual(KINDS.toSorted(), ['done', 'error', 'needs']);
  for (const [kind, sides] of Object.entries(sounds)) {
    assert.equal(sides.length, 2, kind);
    assert.ok(sides[0].length <= 2.5 * RATE, kind);
    assert.ok(sides.every((side) => side.every(Number.isFinite)), kind);
    assert.ok(peak(sides) > 0.1 && peak(sides) < 0.35, `${kind} peaks at ${peak(sides)}`);
  }
});

test('they start and end in silence, without a click', () => {
  for (const [kind, sides] of Object.entries(sounds)) {
    for (const side of sides) {
      assert.ok(Math.abs(side[0]) < 1e-6 && Math.abs(side.at(-1)) < 1e-6, kind);
      let step = 0;
      for (let at = 1; at < side.length; at++) step = Math.max(step, Math.abs(side[at] - side[at - 1]));
      assert.ok(step < 0.06, `${kind} jumps by ${step}`);
    }
    assert.ok(loudness(sides, 0, 0.005) < loudness(sides, 0.03, 0.1) / 4, `${kind} starts softly`);
    assert.ok(loudness(sides, 2, 2.4) < 0.01, `${kind} has died away`);
  }
});

test('the one that needs the user is louder than the one that only says it is finished', () => {
  assert.ok(loudness(sounds.needs, 0, 1) > 1.4 * loudness(sounds.done, 0, 1));
});

// ---- When they are heard ----

const away = { open: null, watched: false };

test('finished, stuck and stopped each have their sound, and only when it changes', () => {
  const ear = createEar();
  const hear = (status) => ear.hear({ id: 'a', status, elsewhere: null, helpers: [] }, away);
  assert.equal(hear('done'), null); // how things were when the app started
  assert.equal(hear('working'), null);
  assert.equal(hear('done'), 'done');
  assert.equal(hear('done'), null);
  assert.equal(hear('working'), null);
  assert.equal(hear('needs'), 'needs');
  assert.equal(hear('error'), 'error');
  assert.equal(hear('idle'), null);
});

test('Claude is not finished while its helpers still work', () => {
  const ear = createEar();
  const hear = (status, ...kinds) => ear.hear({ id: 'a', status, elsewhere: null, helpers: kinds.map((kind) => ({ kind, status: 'working' })) }, away);
  hear('working');
  assert.equal(hear('done', 'helper'), null);
  assert.equal(hear('working'), null);
  assert.equal(hear('done', 'command'), 'done'); // a command can be a server that never ends
});

test('chats at work in the Claude app make no sound here', () => {
  const ear = createEar();
  const hear = (status, elsewhere) => ear.hear({ id: 'a', status, elsewhere, helpers: [] }, away);
  hear('working', 'busy');
  assert.equal(hear('needs', 'busy'), null);
  assert.equal(hear('done', null), null); // it finished there
  hear('working', null);
  assert.equal(hear('done', null), 'done');
});

test('no sound for a chat that finishes before the eyes of the user, but one when it needs them', () => {
  const ear = createEar();
  const hear = (status, looking) => ear.hear({ id: 'a', status, elsewhere: null, helpers: [] }, looking);
  hear('working', away);
  assert.equal(hear('done', { open: 'a', watched: true }), null);
  hear('working', away);
  assert.equal(hear('done', { open: 'b', watched: true }), 'done');
  hear('working', away);
  assert.equal(hear('done', { open: 'a', watched: false }), 'done');
  hear('working', away);
  assert.equal(hear('needs', { open: 'a', watched: true }), 'needs');
});

test('a deleted chat is forgotten', () => {
  const ear = createEar();
  ear.hear({ id: 'a', status: 'working', elsewhere: null, helpers: [] }, away);
  ear.forget('a');
  assert.equal(ear.hear({ id: 'a', status: 'done', elsewhere: null, helpers: [] }, away), null);
});

test('several at once are one sound, unless a more important one follows', () => {
  assert.ok(isTurn(null, 'done', 10));
  assert.ok(!isTurn({ kind: 'done', at: 10 }, 'done', 11));
  assert.ok(isTurn({ kind: 'done', at: 10 }, 'needs', 10.1));
  assert.ok(isTurn({ kind: 'error', at: 10 }, 'needs', 10.1));
  assert.ok(!isTurn({ kind: 'needs', at: 10 }, 'error', 11));
  assert.ok(isTurn({ kind: 'needs', at: 10 }, 'done', 12));
});
