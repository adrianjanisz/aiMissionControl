// Where worlds go. Places are numbered; a folder takes the lowest free number and keeps it for life, so nothing
// moves when others come and go. Places are chosen as seen from the default camera: clear of the hole, clear of
// each other, and at very different depths. Around each place are numbered seats, for more chats in that folder.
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

const RING = 5.2;    // radius of the first circle around a place, and how much wider each next one is
const RING_STEP = 3.4;
const RING_SEATS = 4; // on the first circle. The next ones hold this many more each
const TILT = 0.62;   // how round a circle looks from the default view

const places = []; // { x, y, spread, position, right, up, seats }
const random = seededRandom(40127);

function place(x, y, depth) {
  const spread = (DISTANCE - depth) / DISTANCE; // same spot on screen, whatever the depth
  const position = new Vector3(x * spread, 0, 0).addScaledVector(UP, y * spread).addScaledVector(TOWARDS, depth);
  // The circles of a system: seen from a little above, each leaning its own way.
  const roll = (((places.length * 0.618) % 1) - 0.5) * 0.7;
  const right = new Vector3(Math.cos(roll), 0, 0).addScaledVector(UP, Math.sin(roll));
  const up = new Vector3(-Math.sin(roll), 0, 0).addScaledVector(UP, Math.cos(roll)).multiplyScalar(TILT).addScaledVector(TOWARDS, -Math.sqrt(1 - TILT * TILT));
  places.push({ x, y, spread, roll, position, right, up, seats: [] });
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

/** Picks the roomiest spot on the circle: away from its neighbours, the hole, the edges and the names below worlds. */
function addSeat(n) {
  const { x, y, roll, seats } = places[n];
  let ring = 0;
  for (let left = seats.length; left >= RING_SEATS * (ring + 1); ring++) left -= RING_SEATS * (ring + 1);
  const radius = RING + RING_STEP * ring;
  let best = null;
  for (let step = 0; step < 72; step++) {
    const angle = (step / 72) * Math.PI * 2;
    const u = Math.cos(angle) * radius, v = Math.sin(angle) * radius * TILT;
    const sx = x + u * Math.cos(roll) - v * Math.sin(roll);
    const sy = y + u * Math.sin(roll) + v * Math.cos(roll);
    // Beside the middle rather than above or below it, where the names go.
    let gap = Math.hypot((sx - x) * 1.1, (sy - y) * 0.6);
    for (const other of [...places.filter((place) => place !== places[n]), ...seats]) {
      gap = Math.min(gap, Math.hypot((sx - other.x) * 0.75, (sy - other.y) * 1.2));
    }
    let score = gap - Math.max(0, Math.abs(sy) - 12) - Math.max(0, Math.abs(sx) - 25) * 0.5;
    if ((sx / 12.5) ** 2 + (sy / 7) ** 2 < 1) score -= 8;
    if (!best || score > best.score) best = { score, angle, x: sx, y: sy };
  }
  seats.push({ ...best, radius: radius * places[n].spread });
}

/** Seat number k (from 1) around place n: an angle on a circle of this radius, spanned by `right` and `up`. */
export function seatAt(n, k) {
  placeAt(Math.max(n + 4, FIRST.length - 1)); // the seats keep clear of the next places too
  const { seats, right, up } = places[n];
  while (seats.length < k) addSeat(n);
  const { angle, radius } = seats[k - 1];
  return { angle, radius, right, up };
}
