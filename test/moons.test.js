// What the pointer is on. Moons are small, and they must not get in the way of anything else.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { helperWords } from '../src/renderer/space/palette.js';
import { isCovered, pickAt } from '../src/renderer/space/pick.js';

const moon = (id, more) => ({ id, x: 0, y: 0, radius: 4, depth: 50, solid: true, ...more });
const planet = (id, more) => ({ id, x: 0, y: 0, radius: 30, grip: 34.5, depth: 50, solid: true, moons: [], ...more });
const hole = { x: 500, y: 0, reach: 90, depth: 60 };
const at = (x, y, ...planets) => pickAt({ x, y }, planets, hole)?.id ?? null;

test('a moon can be missed by a little', () => {
  const world = planet('world', { moons: [moon('moon', { x: 60 })] });
  assert.equal(at(60, 0, world), 'moon');
  assert.equal(at(73, 0, world), 'moon');
  assert.equal(at(75, 0, world), null);
  world.moons[0].radius = 40;
  assert.equal(at(107, 0, world), 'moon');
  assert.equal(at(109, 0, world), null);
});

test('a planet keeps its place, except right where a moon passes in front', () => {
  const world = planet('world', { moons: [moon('front', { x: 20, depth: 48 }), moon('beside', { x: 42 })] });
  assert.equal(at(0, 0, world), 'world');
  assert.equal(at(20, 0, world), 'front');
  assert.equal(at(12, 0, world), 'world');
  assert.equal(at(33, 0, world), 'world'); // nine pixels from the one beside it, but on the planet
  assert.equal(at(36, 0, world), 'beside');
});

test('a moon behind a planet cannot be hit, whichever planet it is', () => {
  const behind = moon('behind', { x: 27, depth: 52 });
  const world = planet('world', { moons: [behind] });
  assert.equal(isCovered(behind, [world]), true);
  assert.equal(at(27, 0, world), 'world');
  assert.equal(at(36, 0, world), null); // near it, but it is out of sight
  behind.x = 33;
  assert.equal(isCovered(behind, [world]), false);
  assert.equal(at(38, 0, world), 'behind');

  const far = moon('far', { x: 200, depth: 70 });
  const other = planet('other', { x: 200, depth: 40, radius: 12, grip: 15 });
  const owner = planet('owner', { x: 150, depth: 70, moons: [far] });
  assert.equal(at(210, 0, owner, other), 'other');
  assert.equal(at(216, 0, owner, other), null);
  other.solid = false; // behind the camera, or on its way into the hole
  assert.equal(at(210, 0, owner, other), 'far');
});

test('neither a moon that comes or goes nor those of a world that leaves', () => {
  assert.equal(at(60, 0, planet('world', { moons: [moon('moon', { x: 60, solid: false })] })), null);
  assert.equal(at(60, 0, planet('world', { solid: false, moons: [moon('moon', { x: 60 })] })), null);
});

test('the nearest of two moons, and the hole only when nothing is in front of it', () => {
  const world = planet('world', { moons: [moon('left', { x: 60 }), moon('right', { x: 72 })] });
  assert.equal(at(65, 0, world), 'left');
  assert.equal(at(67, 0, world), 'right');
  const near = planet('near', { x: 440, moons: [moon('front', { x: 500, depth: 55 }), moon('back', { x: 540, depth: 65 })] });
  assert.equal(pickAt({ x: 520, y: 40 }, [near], hole), hole);
  assert.equal(at(500, 0, near), 'front');
  assert.equal(pickAt({ x: 540, y: 0 }, [near], hole), hole);
});

test('what a helper is doing always has words', () => {
  const words = (kind, status, activity = '') => helperWords({ kind, status, activity });
  assert.equal(words('helper', 'working', 'Reading notes.md'), 'Reading notes.md');
  assert.equal(words('helper', 'working'), 'Working');
  assert.equal(words('command', 'working'), 'Command running');
  assert.equal(words('helper', 'done', 'Reading notes.md'), 'Done');
  assert.equal(words('command', 'error'), 'Failed');
  assert.equal(words('command', 'error', 'Stopped'), 'Stopped');
});
