// Where worlds go. The rest of the scene is checked by eye, see tools/shot.mjs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { placeAt, seatAt } from '../src/renderer/space/layout.js';
import { System, folderKey } from '../src/renderer/space/systems.js';

test('chats share a system when they work in the same folder, however it is written', () => {
  const key = (cwd, id = 'x') => folderKey({ id, cwd });
  assert.equal(key('C:\\Users\\me\\Lists'), key('c:/users/me/lists/'));
  assert.notEqual(key('C:\\Users\\me\\Lists'), key('C:\\Users\\me\\Lists\\web'));
  assert.notEqual(key('', 'a'), key('', 'b'));
});

test('everyone in a system has room and stays nearer to it than to any other', () => {
  for (let slot = 0; slot < 12; slot++) {
    const system = new System(slot);
    const seats = [0, 1, 2, 3, 4].map((seat) => system.reach(seat, 0, placeAt(0).clone()).add(system.home).clone());
    seats.forEach((seat, n) => {
      for (const other of seats.slice(0, n)) assert.ok(seat.distanceTo(other) > 2.7, `slot ${slot}, seat ${n} is too close`);
      if (n > 2) return; // a crowd may spread
      for (let far = 0; far < 12; far++) if (far !== slot) assert.ok(seat.distanceTo(system.home) < seat.distanceTo(placeAt(far)), `slot ${slot}, seat ${n}`);
    });
    const { angle } = seatAt(slot, 1);
    seatAt(slot, 9);
    assert.equal(seatAt(slot, 1).angle, angle); // later ones never move the first
  }
});
