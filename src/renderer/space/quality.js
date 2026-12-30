// Keeps every frame on time by drawing with fewer pixels when the graphics card cannot keep up. On time means at the
// display's own rate, which is measured, not assumed: it can be anything, and a window can move to another monitor.

/** Best first. pixels: the most the picture may have, in millions. rays: the ray pass's share of its width and height. */
const LEVELS = [
  { pixels: 8.4, rays: 1, steps: 150, stride: 0.1, samples: 4 },
  { pixels: 8.4, rays: 0.8, steps: 130, stride: 0.115, samples: 4 },
  { pixels: 4.7, rays: 0.66, steps: 110, stride: 0.13, samples: 4 },
  { pixels: 3.3, rays: 0.55, steps: 90, stride: 0.15, samples: 2 },
  { pixels: 2.1, rays: 0.5, steps: 76, stride: 0.17, samples: 2 },
  { pixels: 2.1, rays: 0.36, steps: 64, stride: 0.2, samples: 0 },
  { pixels: 1, rays: 0.36, steps: 56, stride: 0.22, samples: 0 },
];

/** The size of the picture for an area of so many real pixels: all of them, or as many as the level allows. */
export function fitPixels(width, height, pixels) {
  const share = Math.min(1, Math.sqrt((pixels * 1e6) / Math.max(width * height, 1)));
  return [width, height].map((side) => Math.max(1, Math.round(side * share)));
}

const LATE = 1.1;       // times the display's own interval. More than that, on average, is too slow
const ON_TIME = 1.06;   // less than that is as smooth as this display gets
const LOOK = 12;        // frames it takes to see how fast the display is, the first few still held up by old work
const SETTLE = 4;
const HELPED = 0.93;    // two levels down have to shorten a frame at least to this, or the picture is not the problem
const PATIENCE = 12;    // seconds on time before a better level gets a try. Longer after each try that failed
const MOST_PATIENCE = 1800;
const OFTEN = 66;       // times a second the hole is redone, at least
const WAKING = 0.5;     // seconds a card that had little to do may take to get up to speed

export class Quality {
  constructor() {
    this.level = 0;
    this.interval = 1 / 60; // of the display, in seconds
    this.warmup = 2;        // seconds to ignore: shaders compile and textures load at the start
    this.sinceLook = 0;
    this.forget();
    this.reset();
    this.look();
  }

  get settings() {
    return LEVELS[this.level];
  }

  /** How many frames the hole may take to be redrawn: one on a 60 Hz display, two on 144 Hz. */
  get parts() {
    return Math.max(1, Math.floor(1 / this.interval / OFTEN));
  }

  /** While true nothing should be drawn: frames then come as fast as the display goes, whatever the card can do. */
  get looking() {
    return this.gaps !== null;
  }

  look() {
    this.gaps = [];
  }

  /** Another size or another display: what was learned no longer counts. */
  forget() {
    this.patience = PATIENCE;
    this.rest = 0;     // seconds for which slow frames are accepted, because fewer pixels did not help
    this.began = null; // the level and the time per frame before it started to step down
  }

  reset() {
    this.mean = this.interval;
    this.lateFor = 0;
    this.goodFor = 0;
    this.early = 0;
  }

  /** Pictures were drawn less often on purpose, without a tick. What was learned before still counts, the next frames do not. */
  resume() {
    if (this.looking) this.look();
    this.early = 0;
    this.warmup = Math.max(this.warmup, WAKING);
  }

  /** Call once a frame with the real time since the last one. Returns true when the settings changed. */
  tick(dt) {
    if (dt > 0.25) return false; // back from a pause, not a slow frame
    if (this.looking) return this.measure(dt);
    this.sinceLook += dt;
    this.rest = Math.max(0, this.rest - dt);
    if (this.warmup > 0) {
      this.warmup -= dt;
      return false;
    }
    // Quicker than this display is known to go: it must be another one.
    this.early = dt < this.interval * 0.9 ? this.early + 1 : 0;
    if (this.early > 5) {
      this.look();
      return false;
    }
    this.mean += (dt - this.mean) * 0.06;
    const late = this.mean / this.interval;
    if (late > LATE) {
      this.lateFor += dt;
      this.goodFor = 0;
    } else {
      this.lateFor = 0;
      if (late < ON_TIME) this.goodFor += dt;
    }
    if (this.lateFor > (late > 1.3 ? 0.7 : 3) && this.rest === 0) {
      // Before giving anything up, make sure that it is not just a slower display.
      if (this.sinceLook < 10) return this.stepDown();
      this.look();
    } else if (this.goodFor > this.patience && this.level > 0) {
      this.began = null;
      return this.change(this.level - 1);
    }
    return false;
  }

  /** Collects the time between frames in which nothing was drawn. */
  measure(dt) {
    this.gaps.push(dt);
    if (this.gaps.length < LOOK) return false;
    const interval = this.gaps.slice(SETTLE).sort((a, b) => a - b)[2]; // a hiccup makes a gap longer, never shorter
    this.gaps = null;
    this.sinceLook = 0;
    if (Math.abs(interval / this.interval - 1) < 0.08) return this.lateFor > 0 && this.stepDown();
    this.interval = interval;
    this.forget();
    this.reset();
    return false;
  }

  stepDown() {
    const { mean, began, level } = this;
    if (began && level - began.level >= 2 && mean > began.mean * HELPED) {
      // Something else holds the frames up, so the picture may as well look its best.
      this.rest = this.patience;
      this.patience = Math.min(this.patience * 3, MOST_PATIENCE);
      this.began = null;
      return this.change(began.level);
    }
    if (level === LEVELS.length - 1) {
      this.rest = this.patience;
      return false;
    }
    if (!began) {
      this.began = { level, mean };
      this.patience = Math.min(this.patience * 3, MOST_PATIENCE);
    }
    return this.change(Math.min(level + (mean > this.interval * 2.2 ? 2 : 1), LEVELS.length - 1));
  }

  change(level) {
    this.level = level;
    this.warmup = 0.35;
    this.reset();
    return true;
  }
}
