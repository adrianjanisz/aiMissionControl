// Keeps the frame rate up by giving the expensive ray pass fewer pixels when frames take too long.

/** Best first. ratio caps the pixel ratio; rays is the ray pass's share of it. */
const LEVELS = [
  { ratio: 2, rays: 1, steps: 150, stride: 0.1, samples: 4 },
  { ratio: 2, rays: 0.8, steps: 130, stride: 0.115, samples: 4 },
  { ratio: 1.5, rays: 0.66, steps: 110, stride: 0.13, samples: 4 },
  { ratio: 1.25, rays: 0.55, steps: 90, stride: 0.15, samples: 2 },
  { ratio: 1, rays: 0.5, steps: 76, stride: 0.17, samples: 2 },
  { ratio: 1, rays: 0.36, steps: 64, stride: 0.2, samples: 0 },
  { ratio: 0.75, rays: 0.36, steps: 56, stride: 0.22, samples: 0 },
];

const SLOW = 1 / 48;
const FAST = 1 / 57;

export class Quality {
  constructor() {
    this.level = 0;
    this.mean = 1 / 60;
    this.warmup = 90; // frames to ignore: shaders compile and textures load at the start
    this.slowFor = 0;
    this.fastFor = 0;
    this.patience = 12; // seconds of smooth frames before trying a better level
  }

  get settings() {
    return LEVELS[this.level];
  }

  /** Call once a frame with the real time since the last one. Returns true when the settings changed. */
  tick(dt) {
    if (dt > 0.25) return false; // back from a pause, not a slow frame
    if (this.warmup > 0) {
      this.warmup--;
      return false;
    }
    this.mean += (dt - this.mean) * 0.06;
    this.slowFor = this.mean > SLOW ? this.slowFor + dt : 0;
    this.fastFor = this.mean < FAST ? this.fastFor + dt : 0;
    if (this.slowFor > 0.7 && this.level < LEVELS.length - 1) {
      // A better level that did not hold: wait longer before the next try.
      this.patience = Math.min(this.patience * 1.6, 600);
      return this.change(this.level + (this.mean > SLOW * 2 && this.level < LEVELS.length - 2 ? 2 : 1));
    }
    if (this.fastFor > this.patience && this.level > 0) return this.change(this.level - 1);
    return false;
  }

  change(level) {
    this.level = level;
    this.mean = 1 / 60;
    this.slowFor = 0;
    this.fastFor = 0;
    this.warmup = 20;
    return true;
  }
}
