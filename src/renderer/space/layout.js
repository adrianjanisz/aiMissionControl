// Where worlds go. Places are numbered; a world takes the lowest free number and keeps it for life, so nothing
// moves when others come and go. Places are chosen as seen from the default camera: clear of the hole, clear of
// each other, and at very different depths.
import { Vector3 } from 'three';
import { seededRandom } from './palette.js';

/** The default view: a low angle, so the disk is a blade of light and the worlds spread in depth. */
export const VIEW_PITCH = (9 * Math.PI) / 180;
const DISTANCE = 60;

const UP = new Vector3(0, Math.cos(VIEW_PITCH), -Math.sin(VIEW_PITCH));
const TOWARDS = new Vector3(0, Math.sin(VIEW_PITCH), Math.cos(VIEW_PITCH));

// The first eight by hand: [right, up, towards the camera], in the plane through the hole that faces the camera.
const FIRST = [
  [14.2, -5.6, 9],
  [-16.8, 5.4, -5],
  [-13.6, -7.6, 11],
  [13.8, 8.8, -13],
  [-4.6, 10.8, -20],
  [2.2, -10.6, 5],
  [22.6, 1.6, -7],
  [-24.2, -1.6, 1],
];

const places = []; // { flat: [x, y], position }
const random = seededRandom(40127);

function place(x, y, depth) {
  const spread = (DISTANCE - depth) / DISTANCE; // same spot on screen, whatever the depth
  const position = new Vector3(x * spread, 0, 0).addScaledVector(UP, y * spread).addScaledVector(TOWARDS, depth);
  places.push({ x, y, position });
}

function gapTo(x, y) {
  let gap = Infinity;
  for (const other of places) gap = Math.min(gap, Math.hypot((x - other.x) * 0.86, (y - other.y) * 1.12));
  return gap;
}

function grow() {
  const n = places.length;
  if (n < FIRST.length) return place(...FIRST[n]);
  const wide = 24 + n * 0.75;
  const tall = 11.5 + n * 0.38;
  let best = null;
  for (let tries = 0; tries < 900; tries++) {
    const x = (random() * 2 - 1) * wide;
    const y = (random() * 2 - 1) * tall;
    const depth = -21 + random() * 32;
    if ((x / 14.5) ** 2 + (y / 8.4) ** 2 < 1) continue;
    const spread = (DISTANCE - depth) / DISTANCE;
    if (Math.hypot(x * spread, y * spread, depth) < 15) continue;
    const gap = gapTo(x, y);
    // Enough room comes first; among roomy places the one nearest the middle wins.
    const score = Math.min(gap, 7.4) * 10 - Math.max(Math.abs(x) / 2.05, Math.abs(y));
    if (!best || score > best.score) best = { score, x, y, depth };
  }
  place(best.x, best.y, best.depth);
}

/** The home of place number n, in world units. */
export function placeAt(n) {
  while (places.length <= n) grow();
  return places[n].position;
}
