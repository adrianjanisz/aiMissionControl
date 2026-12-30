// The picture gets simpler when the graphics card is too slow for the display, and only then.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Quality, fitPixels } from '../src/renderer/space/quality.js';

const SHARE = [1, 0.88, 0.78, 0.68, 0.58, 0.47, 0.31]; // of the work, at each level

/** Plays so many seconds on a display with a card that needs `work` ms for the best picture. other: ms that no level can save. */
function play(quality, seconds, { hz, work = 0, other = 0, hiccup = 0 }) {
  const seen = { changes: [], looks: 0, was: 0 };
  let ahead = 0; // how far behind the card is, in ms
  for (let t = 0, n = 0; t < seconds; n++) {
    const tick = 1000 / hz;
    const need = quality.looking ? 0 : work * SHARE[quality.level] + other + (hiccup && n % hiccup === 0 ? 60 : 0);
    // Frames start on the display's beat, and skip beats when the card is not done.
    ahead = Math.max(0, ahead + need - tick);
    let beats = 1;
    while (ahead > tick) { ahead -= tick; beats++; }
    const dt = (beats * tick) / 1000;
    const looking = quality.looking;
    if (quality.tick(dt)) seen.changes.push([+t.toFixed(1), quality.level]);
    if (!looking && quality.looking) seen.looks++;
    t += dt;
  }
  return seen;
}

test('it finds out how fast the display is and leaves the picture alone when the card keeps up', () => {
  for (const hz of [60, 75, 120, 144, 165, 240, 360]) {
    const quality = new Quality();
    const { changes } = play(quality, 60, { hz, work: 2.5 });
    assert.equal(Math.round(1 / quality.interval), hz);
    assert.deepEqual(changes, [], `${hz} Hz`);
  }
});

test('the hole is redone at least 60 times a second, whatever the display', () => {
  for (const [hz, parts] of [[60, 1], [75, 1], [100, 1], [120, 1], [144, 2], [165, 2], [240, 3], [360, 5]]) {
    const quality = new Quality();
    play(quality, 1, { hz });
    assert.equal(quality.parts, parts, `${hz} Hz`);
    assert.ok(hz / parts >= 60);
  }
});

test('a card that reaches 60 but not 144 gives up pixels only on the fast display', () => {
  const slow = new Quality();
  assert.deepEqual(play(slow, 60, { hz: 60, work: 11 }).changes, []);
  const fast = new Quality();
  play(fast, 30, { hz: 144, work: 11 });
  assert.ok(11 * SHARE[fast.level] < (1000 / 144) * 1.1, `level ${fast.level} is still too slow`);
  assert.ok(11 * SHARE[fast.level - 1] > 1000 / 144, `level ${fast.level} gives up too much`);
});

test('it does not go back and forth between levels', () => {
  const quality = new Quality();
  const { changes } = play(quality, 1800, { hz: 144, work: 8 });
  assert.ok(changes.length <= 12, `${changes.length} changes in half an hour`);
  const { changes: later } = play(quality, 1800, { hz: 144, work: 8 });
  assert.ok(later.length <= 4, `${later.length} changes in the next half hour`);
});

test('it comes back once the card has time again', () => {
  const quality = new Quality();
  play(quality, 20, { hz: 144, work: 30 });
  assert.ok(quality.level > 3);
  play(quality, 1200, { hz: 144, work: 3 });
  assert.equal(quality.level, 0);
});

test('moving the window to another monitor is not a slow card', () => {
  const quality = new Quality();
  play(quality, 20, { hz: 144, work: 3 });
  const { changes, looks } = play(quality, 60, { hz: 60, work: 3 });
  assert.deepEqual(changes, []);
  assert.equal(looks, 1);
  assert.equal(Math.round(1 / quality.interval), 60);
  assert.deepEqual(play(quality, 60, { hz: 165, work: 3 }).changes, []);
  assert.equal(Math.round(1 / quality.interval), 165);
});

test('a hiccup now and then costs nothing', () => {
  const quality = new Quality();
  assert.deepEqual(play(quality, 120, { hz: 144, work: 3, hiccup: 300 }).changes, []);
});

test('after a rest it goes on with what it knew, also when the card needs a moment to get going', () => {
  const quality = new Quality();
  play(quality, 30, { hz: 144, work: 8 });
  const { level, interval, patience } = quality;
  assert.ok(level > 0);
  for (let n = 0; n < 10; n++) {
    quality.resume();
    const { changes, looks } = play(quality, 0.45, { hz: 144, work: 20 });
    assert.deepEqual([changes, looks], [[], 0]);
    assert.deepEqual([play(quality, 1, { hz: 144, work: 8 }).changes, quality.level], [[], level]);
  }
  assert.deepEqual([quality.interval, quality.patience], [interval, patience]);
});

test('a rest in the middle of finding out how fast the display is starts that over', () => {
  const quality = new Quality();
  play(quality, 0.05, { hz: 144 });
  assert.ok(quality.looking);
  quality.resume();
  play(quality, 1, { hz: 144 });
  assert.equal(Math.round(1 / quality.interval), 144);
});

test('when fewer pixels do not help, the best picture comes back', () => {
  const quality = new Quality();
  play(quality, 9, { hz: 144, work: 0.6, other: 14 });
  assert.equal(quality.level, 0);
});

test('the picture has the real pixels of the window, however far the text is zoomed', () => {
  assert.deepEqual(fitPixels(1920, 1080, 8.4), [1920, 1080]);
  assert.deepEqual(fitPixels((1920 / 1.1) * 1.1, (1080 / 1.1) * 1.1, 8.4), [1920, 1080]);
  assert.deepEqual(fitPixels(3840, 2160, 8.4), [3840, 2160]);
  const [width, height] = fitPixels(3840, 2160, 2.1);
  assert.ok(width * height < 2.11e6 && Math.abs(width / height - 16 / 9) < 0.01);
});
