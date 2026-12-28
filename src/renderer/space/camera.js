// The camera: slow drift, orbit and zoom by hand, and flights that can change their mind half way.
//
// The goal is worked out fresh every frame from what is focused. The camera itself moves in coordinates centred on
// the hole (distance, bearing, height) on critically damped springs, so a flight sweeps around the hole instead of
// through it, and a new goal bends the path without a jolt.
import { PerspectiveCamera, Vector3 } from 'three';
import { VIEW_PITCH } from './layout.js';

export const FIELD = 30; // vertical field of view, degrees
export const TAN_HALF = Math.tan((FIELD * Math.PI) / 360);

const TURN = Math.PI * 2;
const PITCH_LIMIT = 1.35;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const near = (angle, to) => to + ((((angle - to) % TURN) + TURN * 1.5) % TURN) - Math.PI;

class Spring {
  constructor(value = 0) {
    this.value = value;
    this.speed = 0;
    this.goal = value;
  }

  step(dt, rate) {
    const gap = this.value - this.goal;
    const push = (this.speed + rate * gap) * dt;
    const decay = Math.exp(-rate * dt);
    this.speed = (this.speed - rate * push) * decay;
    this.value = this.goal + (gap + push) * decay;
  }

  snap(value = this.goal) {
    this.value = value;
    this.goal = value;
    this.speed = 0;
  }
}

/** Same maths as LENS in glsl.js: where a point behind the hole appears to be. Writes into out. */
export function lensPoint(point, eye, out) {
  const dl = eye.length();
  const ax = -eye.x / dl, ay = -eye.y / dl, az = -eye.z / dl;
  const rx = point.x - eye.x, ry = point.y - eye.y, rz = point.z - eye.z;
  const ds = rx * ax + ry * ay + rz * az;
  out.copy(point);
  if (ds <= dl) return 0;
  const ox = rx - ax * ds, oy = ry - ay * ds, oz = rz - az * ds;
  const len = Math.max(Math.hypot(ox, oy, oz), 1e-4);
  const beta = len / ds;
  const theta = 0.5 * (beta + Math.sqrt(beta * beta + (4 * (ds - dl)) / (dl * ds)));
  const k = (theta * ds) / len;
  out.set(eye.x + ax * ds + ox * k, eye.y + ay * ds + oy * k, eye.z + az * ds + oz * k);
  return ds - dl;
}

const SIDE = -0.44; // the usual bearing and height of the camera around a focused world, seen from the hole
const RISE = 0.1;

export class CameraRig {
  /** Direction from a world at this place to where the camera usually ends up. */
  static outward(position, out) {
    const bearing = Math.atan2(position.x, position.z) + SIDE;
    const pitch = Math.atan2(position.y, Math.hypot(position.x, position.z)) + RISE;
    return out.set(Math.sin(bearing) * Math.cos(pitch), Math.sin(pitch), Math.cos(bearing) * Math.cos(pitch));
  }

  constructor() {
    this.camera = new PerspectiveCamera(FIELD, 1.6, 0.05, 900);
    this.width = 1;
    this.height = 1;
    this.focus = null; // { position, radius, others } of the focused world
    this.calm = false; // prefers-reduced-motion

    this.reach = new Spring(Math.log(60));
    this.bearing = new Spring(0);
    this.pitch = new Spring(VIEW_PITCH);
    this.look = [new Spring(), new Spring(), new Spring()];
    this.inset = new Spring(0);
    this.zoom = 1;
    this.turn = 0; // what the user added by dragging
    this.tip = 0;
    this.mapDistance = 60;
    this.mapGoal = 60;
    this.sinceCut = 99; // seconds since the last change of subject
    this.sway = 0;
    this.pointerX = 0;
    this.pointerY = 0;
    this.leanX = 0;
    this.leanY = 0;
    this.side = SIDE;
    this.rise = RISE;
    this.goal = new Vector3();
    this.lookGoal = new Vector3();
    this.first = true;
  }

  resize(width, height) {
    this.width = width;
    this.height = height;
    this.camera.aspect = width / height;
  }

  /** Subject changed: null for the whole map. In calm mode the caller fades out first and then calls snap(). */
  setFocus(world) {
    this.focus = world;
    this.zoom = 1;
    this.turn = 0;
    this.tip = 0;
    this.sinceCut = 0;
    if (world) this.chooseSide();
  }

  /** Picks the angle on the world with the fewest others in the way. The hole always ends up behind, to the left. */
  chooseSide() {
    const { position, radius, others } = this.focus;
    let best = -Infinity;
    // Less room beside the panel: bring the hole closer to the world.
    const usual = SIDE * clamp((this.width - this.inset.goal) / this.height / 1.75, 0.55, 1);
    for (const side of [usual, usual * 1.2, usual * 0.8]) {
      for (const rise of [RISE, -0.06, 0.24, -0.2]) {
        this.poseAround(position, radius, side, rise, this.goal);
        let clear = 9;
        for (const other of others()) {
          clear = Math.min(clear, segmentDistance(other.position, this.goal, position) - other.radius);
        }
        const score = Math.min(clear, 1.6) * 4 - Math.abs(side - usual) - Math.abs(rise - RISE);
        if (score > best) {
          best = score;
          this.side = side;
          this.rise = rise;
        }
      }
    }
  }

  poseAround(position, radius, side, rise, out) {
    const usable = Math.min(this.height, (this.width - this.inset.goal) * 0.86);
    const share = (0.52 * usable) / this.height; // the world's diameter, as a share of the window's height
    const distance = (radius / Math.sin(Math.atan(share * TAN_HALF))) * this.zoom;
    const flat = Math.hypot(position.x, position.z);
    const bearing = Math.atan2(position.x, position.z) + side;
    const pitch = clamp(Math.atan2(position.y, flat) + rise, -PITCH_LIMIT, PITCH_LIMIT);
    out.set(Math.sin(bearing) * Math.cos(pitch), Math.sin(pitch), Math.cos(bearing) * Math.cos(pitch));
    return out.multiplyScalar(distance).add(position);
  }

  /** How far back the default view must stand for every world, and its label, to be in the picture. */
  fit(worlds) {
    const usable = Math.max(200, this.width - this.inset.goal);
    const tanX = (TAN_HALF * usable) / this.height;
    let distance = 41;
    const cos = Math.cos(VIEW_PITCH), sin = Math.sin(VIEW_PITCH);
    for (const world of worlds) {
      if (world.leaving) continue;
      const { x, y, z } = world.home;
      const towards = y * sin + z * cos;
      const up = y * cos - z * sin;
      const room = world.extent;
      distance = Math.max(distance, towards + (Math.abs(x) + room) / (tanX * 0.93));
      distance = Math.max(distance, towards + (up + room) / (TAN_HALF * 0.86));
      distance = Math.max(distance, towards + (room + 0.7 - up) / (TAN_HALF * 0.88));
    }
    this.mapGoal = distance;
  }

  drag(dx, dy) {
    const pace = this.focus ? 0.0052 : 0.0042;
    this.turn -= dx * pace;
    this.tip += dy * pace;
    this.sinceCut = Math.max(this.sinceCut, 1.6);
  }

  wheel(amount) {
    const [low, high] = this.focus ? [0.62, 3.2] : [0.42, 1.7];
    this.zoom = clamp(this.zoom * Math.exp(clamp(amount, -240, 240) * 0.0011), low, high);
    this.sinceCut = Math.max(this.sinceCut, 1.6);
  }

  recenter() {
    this.turn = 0;
    this.tip = 0;
    this.zoom = 1;
    this.sinceCut = Math.min(this.sinceCut, 1);
  }

  snap() {
    this.aim();
    for (const spring of [this.reach, this.bearing, this.pitch, ...this.look, this.inset]) spring.snap();
    this.sinceCut = 99;
  }

  /** Sets every spring's goal from the current subject. */
  aim() {
    const { goal, lookGoal } = this;
    const swayX = this.calm ? 0 : Math.sin(this.sway * 0.07) * 0.045 + Math.sin(this.sway * 0.031 + 1) * 0.03;
    const swayY = this.calm ? 0 : Math.sin(this.sway * 0.052 + 2) * 0.016;
    if (this.focus) {
      const { position, radius } = this.focus;
      this.tip = clamp(this.tip, -1.2, 1.2);
      this.poseAround(position, radius, this.side + this.turn + swayX * 0.7 - this.leanX * 0.03, this.rise + this.tip + swayY + this.leanY * 0.02, goal);
      // Never inside the hole.
      const far = goal.length();
      if (far < 9) goal.multiplyScalar(9 / Math.max(far, 1e-3));
      lookGoal.copy(position);
    } else {
      const pitch = clamp(VIEW_PITCH + this.tip + swayY + this.leanY * 0.022, -PITCH_LIMIT, PITCH_LIMIT);
      this.tip = clamp(this.tip, -PITCH_LIMIT - VIEW_PITCH, PITCH_LIMIT - VIEW_PITCH);
      const bearing = this.turn + swayX - this.leanX * 0.035;
      const distance = this.mapDistance * this.zoom;
      goal.set(Math.sin(bearing) * Math.cos(pitch), Math.sin(pitch), Math.cos(bearing) * Math.cos(pitch)).multiplyScalar(distance);
      lookGoal.set(0, 0, 0);
    }
    const distance = goal.length();
    this.reach.goal = Math.log(distance);
    this.pitch.goal = Math.asin(clamp(goal.y / distance, -1, 1));
    this.bearing.goal = near(Math.atan2(goal.x, goal.z), this.bearing.value);
    this.look[0].goal = lookGoal.x;
    this.look[1].goal = lookGoal.y;
    this.look[2].goal = lookGoal.z;
  }

  update(dt) {
    this.sway += dt;
    this.sinceCut += dt;
    this.mapDistance += (this.mapGoal - this.mapDistance) * (this.first ? 1 : 1 - Math.exp(-dt * 1.7)); // room for a newcomer
    const ease = 1 - Math.exp(-dt * 3);
    this.leanX += ((this.calm ? 0 : this.pointerX) - this.leanX) * ease;
    this.leanY += ((this.calm ? 0 : this.pointerY) - this.leanY) * ease;
    this.aim();
    if (this.first) {
      this.first = false;
      this.snap();
    }

    // Flights start gently and settle softly; a hand on the mouse gets a quick answer.
    const settle = clamp((this.sinceCut - 1.4) / 2.2, 0, 1);
    const start = clamp(this.sinceCut / 0.9, 0, 1);
    const rate = 0.7 + 1.9 * start * start * (3 - 2 * start) + 5.4 * settle * settle;
    // Long way round: swing wide, then come in.
    const wide = Math.min(Math.abs(this.bearing.goal - this.bearing.value), 2.2);
    this.reach.goal += wide * 0.13 * (1 - settle);
    this.reach.step(dt, rate);
    this.bearing.step(dt, rate);
    this.pitch.step(dt, rate);
    for (const axis of this.look) axis.step(dt, rate * 1.12);
    this.inset.step(dt, 5);

    const { camera } = this;
    const distance = Math.exp(this.reach.value);
    const bearing = this.bearing.value, pitch = this.pitch.value;
    camera.position.set(Math.sin(bearing) * Math.cos(pitch), Math.sin(pitch), Math.cos(bearing) * Math.cos(pitch)).multiplyScalar(distance);
    camera.lookAt(this.look[0].value, this.look[1].value, this.look[2].value);
    camera.rotateZ(clamp(this.bearing.speed * 0.10, -0.16, 0.16) * (this.calm ? 0 : 1)); // lean into the turn
    // Slides the picture so the subject is centred in the part the chat panel leaves free.
    camera.setViewOffset(this.width, this.height, this.inset.value / 2, 0, this.width, this.height);
    camera.updateMatrixWorld();
  }
}

function segmentDistance(point, a, b) {
  const x = b.x - a.x, y = b.y - a.y, z = b.z - a.z;
  const t = clamp(((point.x - a.x) * x + (point.y - a.y) * y + (point.z - a.z) * z) / (x * x + y * y + z * z), 0, 1);
  return Math.hypot(a.x + x * t - point.x, a.y + y * t - point.y, a.z + z * t - point.z);
}
