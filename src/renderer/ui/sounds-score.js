// The three short sounds an agent can make, worked out sample by sample, so there are no files and they can be measured
// in the tests. They use the notes and the glass and organ pipes of the background music (tools/music-score.js) and
// belong to its key, F sharp minor, so they fit over any bar of it.

export const RATE = 48_000; // samples a second
const LENGTH = 2.4; // seconds, with the room dying away
const ATTACK = 0.022; // soft enough not to startle anyone
const CLOSE = 0.5; // the end fades out completely
const SILENT = 1e-5;

// Loudness of each harmonic, and how much sooner the higher ones are gone.
const GLASS = { harmonics: [1, 0.32, 0.1, 0.12, 0.02, 0.04], damping: 1.5 };
const PIPE = { harmonics: [1, 0.5, 0.3, 0.16, 0.08, 0.04], damping: 0.5 };

// Notes as [MIDI number, seconds from the start, loudness, seconds until it is hardly there, sound, left or right].
const SOUNDS = {
  // Home: up to the key note.
  done: {
    level: 0.17,
    notes: [
      [73, 0, 0.8, 0.5, GLASS, -0.25],
      [78, 0.15, 1, 0.8, GLASS, 0.2],
      [66, 0.15, 0.3, 0.9, PIPE, 0],
    ],
  },
  // A question: three steps up to a note that wants to go on, and its echo.
  needs: {
    level: 0.27,
    notes: [
      [69, 0, 0.85, 0.5, GLASS, -0.35],
      [73, 0.14, 0.9, 0.55, GLASS, 0],
      [80, 0.28, 1, 0.8, GLASS, 0.3],
      [80, 0.72, 0.5, 0.8, GLASS, -0.3],
      [57, 0, 0.3, 1.1, PIPE, 0],
    ],
  },
  // Two steps down, low, on the pipes.
  error: {
    level: 0.27,
    notes: [
      [57, 0, 0.85, 0.7, PIPE, -0.15],
      [54, 0.24, 1, 1, PIPE, 0.15],
      [42, 0.24, 0.45, 1, PIPE, 0],
    ],
  },
};

export const KINDS = Object.keys(SOUNDS);

function ring(sides, [note, start, loud, length, { harmonics, damping }, pan]) {
  const pitch = 440 * 2 ** ((note - 69) / 12);
  const first = Math.round(start * RATE);
  const rise = ATTACK * RATE;
  const angle = ((pan + 1) * Math.PI) / 4;
  sides.forEach((side, n) => {
    const share = loud * (n ? Math.sin(angle) : Math.cos(angle));
    harmonics.forEach((strength, k) => {
      // A hair apart between the ears, which makes it wide and warm.
      const turn = (2 * Math.PI * pitch * (k + 1) * (n ? 1.0009 : 0.9991)) / RATE;
      const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
      const keep = Math.exp((-3 * (1 + k * damping)) / length / RATE);
      let level = share * strength;
      let x = 0; // a point going round, whose height is the wave
      let y = 1;
      for (let at = first; at < side.length && level > SILENT; at++) {
        const t = at - first;
        side[at] += level * x * (t < rise ? 0.5 - 0.5 * Math.cos((Math.PI * t) / rise) : 1);
        [x, y] = [x * cos + y * sin, y * cos - x * sin];
        level *= keep;
      }
    });
  });
}

/** A small stone room: eight echoes that feed each other, duller each time round. */
function room(sides) {
  const lines = [0.0297, 0.0371, 0.0411, 0.0437, 0.0533, 0.0601, 0.0677, 0.0731].map((delay) => new Float32Array(Math.round(delay * RATE)));
  const dull = new Float32Array(lines.length);
  const heard = new Float32Array(lines.length);
  const [left, right] = sides;
  for (let at = 0; at < left.length; at++) {
    let sum = 0;
    let wetLeft = 0;
    let wetRight = 0;
    for (let n = 0; n < lines.length; n++) {
      dull[n] += 0.32 * (lines[n][at % lines[n].length] - dull[n]);
      heard[n] = dull[n];
      sum += heard[n];
      if (n % 2) wetRight += heard[n];
      else wetLeft += heard[n];
    }
    for (let n = 0; n < lines.length; n++) {
      lines[n][at % lines[n].length] = (n % 2 ? right[at] : left[at]) + 0.86 * (heard[n] - (2 / lines.length) * sum);
    }
    left[at] = 0.8 * left[at] + 0.2 * wetLeft;
    right[at] = 0.8 * right[at] + 0.2 * wetRight;
  }
}

/** Two sides of samples for 'done', 'needs' or 'error'. */
export function render(kind) {
  const { level, notes } = SOUNDS[kind];
  const size = Math.round(LENGTH * RATE);
  const sides = [new Float32Array(size), new Float32Array(size)];
  for (const note of notes) ring(sides, note);
  room(sides);
  let peak = 0;
  for (const side of sides) for (const value of side) peak = Math.max(peak, Math.abs(value));
  const close = CLOSE * RATE;
  for (const side of sides) {
    for (let at = 0; at < size; at++) {
      const left = size - 1 - at;
      side[at] *= (level / peak) * (left < close ? Math.sin((Math.PI * left) / (2 * close)) ** 2 : 1);
    }
  }
  return sides;
}
