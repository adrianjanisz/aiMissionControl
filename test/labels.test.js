// How much the names on the map say. They have to stay calm: nothing may come and go because a planet drifts a little.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Labels } from '../src/renderer/space/labels.js';

const FULL = 0, SLIM = 1, CUT = 2;
const VIEW = { width: 1200, height: 800, inset: 0, corner: { width: 0, height: 0 }, coreX: 0, coreY: 0, coreOn: false, coreAlways: false };
const element = () => ({ style: {}, classList: { toggle() {}, contains: () => false } });

/** A label as measure() leaves it. The usual one has a name on two lines, a folder and an activity. */
const label = (id, more) => ({
  id, button: element(), moons: [], name: id, cwd: '', x: 600, y: 400, radius: 20, reach: 30, depth: 90, solid: true, strength: 1,
  shown: true, urgent: false, subject: false, aside: false, hot: false, fresh: true, stale: false,
  fullWidth: 234, fullHeight: 82, slimWidth: 234, slimHeight: 47, cutHeight: 28, wraps: true,
  place: 0, held: 0, size: FULL, fits: true, roomy: 0, dx: 0, dy: 0, left: NaN, top: NaN, ...more,
});

/** Something that takes this much room, and takes it first. */
const wall = (x, y, width, height) => label(`wall at ${x}, ${y}`, { x, y, reach: 0, urgent: true, wraps: false, fullWidth: width, fullHeight: height, slimWidth: width, slimHeight: height });

/** A planet between walls, with this much room under it and over it. */
function narrow(room) {
  const one = label('one');
  const under = wall(600, 430 + room, 1100, 60), over = wall(600, 370 - room - 60, 1100, 60);
  const labels = Object.assign(Object.create(Labels.prototype), {
    items: new Set([one, under, over, wall(300, 391, 520, 18), wall(900, 391, 520, 18)]),
    order: [], names: [], since: 0, core: element(), coreX: 0, coreY: 0,
  });
  return {
    one,
    /** Lets some time go by and says how often the label has changed. */
    wait(seconds, next = room) {
      under.y = 430 + next;
      over.y = 370 - next - 60;
      let changes = 0;
      for (let t = 0, was = one.size; t < seconds; t += 0.12, was = one.size) {
        labels.update(0.12, VIEW);
        if (one.size !== was) changes++;
      }
      return changes;
    },
  };
}

test('a long name is whole as long as there is room, and is cut short before it goes away', () => {
  const says = (room) => {
    const { one, wait } = narrow(room);
    wait(1);
    return one.fits ? one.size : 'nothing';
  };
  assert.deepEqual([100, 60, 36, 20].map(says), [FULL, SLIM, CUT, 'nothing']);
});

test('a label says less at once, and more only when that will last', () => {
  const { one, wait } = narrow(100);
  wait(1);
  let changes = 0;
  for (let n = 0; n < 120; n++) changes += wait(0.5, n % 2 ? 91 : 85); // it takes 88
  assert.equal(changes, 1);
  assert.equal(one.size, SLIM);
  assert.equal(wait(0.5, 110), 0);
  assert.equal(wait(2, 110), 1);
  assert.equal(one.size, FULL);
});

test('the names keep clear of the open chat and of the sound control', () => {
  const one = label('one', { x: 700 });
  const labels = Object.assign(Object.create(Labels.prototype), { items: new Set([one]), order: [], names: [], since: 0, core: element(), coreX: 0, coreY: 0 });
  for (let n = 0; n < 20; n++) labels.update(0.12, { ...VIEW, inset: 460 });
  assert.ok(one.boxX + one.boxW <= 1200 - 460, `ends at ${one.boxX + one.boxW}`);
  Object.assign(one, { x: 200, y: 670, fresh: true });
  labels.update(0.12, VIEW);
  assert.equal(one.boxY, 700); // under its planet
  for (let n = 0; n < 20; n++) labels.update(0.12, { ...VIEW, corner: { width: 287, height: 52 } });
  assert.ok(one.boxY + one.boxH <= 800 - 52 || one.boxX >= 287, `at ${one.boxX}, ${one.boxY}`);
});
