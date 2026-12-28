// The app's own background music: a slow piece for pipe organ in a very large room. Written for Event Horizon.
// Runs in a page, because it is played by the browser's audio engine. See music.mjs.

export const RATE = 48_000;
const BEAT = 1; // seconds
const SPAN = 8 * BEAT; // one chord
const TAIL = 18; // the last notes and the room dying away

// Notes are MIDI numbers. `air` is how far the organ is opened up, `ripple` how loud the moving figure is.
const CHORDS = [
  // Far away
  { bass: 30, notes: [49, 57, 61, 68], air: 0.12, ripple: 0 },
  { bass: 26, notes: [50, 57, 61, 64], air: 0.16, ripple: 0 },
  { bass: 35, notes: [50, 54, 57, 64], air: 0.2, ripple: 0.12 },
  { bass: 37, notes: [52, 56, 59, 64], air: 0.24, ripple: 0.24 },
  // Drifting closer
  { bass: 30, notes: [54, 57, 61, 68], air: 0.3, ripple: 0.42 },
  { bass: 28, notes: [52, 57, 61, 71], air: 0.36, ripple: 0.52 },
  { bass: 26, notes: [54, 57, 61, 69], air: 0.44, ripple: 0.62 },
  { bass: 28, notes: [52, 57, 59, 66], air: 0.54, ripple: 0.72 },
  // The whole organ
  { bass: 26, notes: [54, 57, 61, 64, 69], air: 0.74, ripple: 0.8 },
  { bass: 28, notes: [52, 56, 59, 64, 71], air: 0.84, ripple: 0.84 },
  { bass: 37, notes: [52, 56, 59, 64, 68], air: 0.9, ripple: 0.86 },
  { bass: 30, notes: [54, 57, 61, 66, 73], air: 1, ripple: 0.9 },
  { bass: 35, notes: [54, 57, 62, 66, 74], air: 0.98, ripple: 0.9 },
  { bass: 37, notes: [52, 57, 61, 64, 73], air: 0.9, ripple: 0.82 },
  { bass: 26, notes: [54, 57, 61, 66, 69], air: 0.76, ripple: 0.7 },
  { bass: 28, notes: [52, 57, 59, 64, 71], air: 0.6, ripple: 0.58 },
  // Letting go
  { bass: 30, notes: [49, 57, 61, 68], air: 0.42, ripple: 0.44 },
  { bass: 26, notes: [50, 57, 61, 66], air: 0.3, ripple: 0.3 },
  { bass: 35, notes: [50, 54, 61, 64], air: 0.2, ripple: 0.16 },
  { bass: 25, notes: [49, 54, 56, 63], air: 0.15, ripple: 0.05 },
];
export const LENGTH = CHORDS.length * SPAN; // seconds, and it flows back into its start

// [chord it starts in, beat, note, beats]
const MELODY = [
  [8, 0, 78, 4], [8, 4, 76, 2], [8, 6, 73, 2],
  [9, 0, 71, 6], [9, 6, 68, 2],
  [10, 0, 76, 4], [10, 4, 80, 4],
  [11, 0, 78, 6], [11, 6, 73, 2],
  [12, 0, 74, 4], [12, 4, 78, 2], [12, 6, 76, 2],
  [13, 0, 73, 5], [13, 5, 71, 3],
  [14, 0, 69, 4], [14, 4, 73, 4],
  [15, 0, 71, 4], [15, 4, 69, 4],
  [16, 0, 66, 8],
];

// Steps through a chord spread over two octaves: up, then tumbling down in uneven groups.
const RIPPLE = [0, 3, 5, 6, 4, 5, 2, 3, 1, 4, 6, 7, 5, 3, 4, 2];
const ACCENT = [1, 0.55, 0.7, 0.85, 0.5, 0.65, 0.8, 0.5, 0.9, 0.55, 0.7, 0.85, 0.5, 0.75, 0.6, 0.5];

// Loudness of each harmonic, for each kind of pipe.
const PIPES = {
  flute: [1, 0.06, 0.13, 0.015, 0.03],
  string: [0.6, 0.55, 0.45, 0.34, 0.26, 0.19, 0.14, 0.1, 0.07, 0.05],
  principal: [1, 0.55, 0.36, 0.2, 0.13, 0.08, 0.05, 0.03],
  pedal: [1, 0.42, 0.2, 0.1, 0.05],
};

// [pipe, times the written pitch, loudness, how far the organ must be open before it speaks]
const STOPS = [
  ['flute', 1, 0.5, 0],
  ['string', 1.0018, 0.2, 0],
  ['string', 0.9983, 0.2, 0.1],
  ['flute', 2, 0.16, 0.2],
  ['principal', 1, 0.3, 0.4],
  ['principal', 2.0015, 0.13, 0.55],
  ['flute', 2.9966, 0.06, 0.65],
  ['principal', 4.004, 0.035, 0.75],
];

/** The same numbers every time, so the file only changes when the music does. */
function random(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pitch = (note) => 440 * 2 ** ((note - 69) / 12);

/** A stone hall: high notes die within two seconds, low ones hang for seven. */
function hall(context, chance) {
  const seconds = 9;
  const buffer = context.createBuffer(2, seconds * RATE, RATE);
  const middle = Float32Array.from({ length: seconds * RATE }, () => chance() * 2 - 1); // what both ears share
  for (let side = 0; side < 2; side++) {
    const data = buffer.getChannelData(side);
    let low = 0;
    let mid = 0;
    for (let n = 0; n < data.length; n++) {
      const t = n / RATE;
      const white = 0.8 * middle[n] + 0.6 * (chance() * 2 - 1);
      low += 0.035 * (white - low);
      mid += 0.3 * (white - mid);
      const swell = Math.min(1, t / 0.09); // the far walls answer a little later
      data[n] = swell * (low * 2.9 * 10 ** ((-3 * t) / 7) + (mid - low) * 1.25 * 10 ** ((-3 * t) / 4.6) + (white - mid) * 0.5 * 10 ** ((-3 * t) / 1.9));
    }
  }
  return buffer;
}

/** One stretch of the piece. Several can play at once, each on its own thread. */
function stage(from, length, echo) {
  const context = new OfflineAudioContext(2, length * RATE, RATE);
  const waves = Object.fromEntries(
    Object.entries(PIPES).map(([name, harmonics]) => {
      const imag = new Float32Array([0, ...harmonics]);
      return [name, context.createPeriodicWave(new Float32Array(imag.length), imag, { disableNormalization: true })];
    }),
  );

  const master = context.createGain();
  const room = new ConvolverNode(context, { buffer: echo });
  const wet = new GainNode(context, { gain: 0.62 });
  const dry = new GainNode(context, { gain: 0.5 });
  const cut = new BiquadFilterNode(context, { type: 'highpass', frequency: 24 });
  master.connect(dry).connect(cut);
  master.connect(room).connect(wet).connect(cut);
  cut.connect(context.destination);

  // The wind in the pipes is never perfectly steady.
  const drift = [0.11, 0.17, 0.23].map((frequency) => {
    const depth = new GainNode(context, { gain: 2.2 }); // cents
    const wave = new OscillatorNode(context, { frequency });
    wave.connect(depth);
    wave.start();
    return depth;
  });

  function pipe({ wave, frequency, start: when, length, loud, attack, release, pan, bright, wind }) {
    const start = when - from;
    const tone = new OscillatorNode(context, { frequency, periodicWave: waves[wave] });
    drift[wind].connect(tone.detune);
    const level = new GainNode(context, { gain: 0 });
    level.gain.setValueAtTime(0, start);
    level.gain.setTargetAtTime(loud, start, attack / 3);
    level.gain.setTargetAtTime(0, start + length, release / 4);
    let last = tone.connect(level);
    if (bright) last = last.connect(new BiquadFilterNode(context, { type: 'lowpass', frequency: bright, Q: 0.4 }));
    last.connect(new StereoPannerNode(context, { pan })).connect(master);
    tone.start(start);
    tone.stop(start + length + release * 2.5);
  }

  return { context, master, pipe };
}

/** Every pipe that sounds, and when. */
function score(chance) {
  const sounds = [];
  const pipe = (sound) => sounds.push({ pan: 0, bright: 0, wind: Math.floor(chance() * 3), ...sound });

  CHORDS.forEach(({ bass, notes, air, ripple }, n) => {
    const start = n * SPAN;
    const next = CHORDS[(n + 1) % CHORDS.length];

    // Feet: a 16 foot pipe, and one an octave below it once the organ opens.
    pipe({ wave: 'pedal', frequency: pitch(bass + 12), start, length: SPAN, loud: 0.085 + 0.075 * air, attack: 1.6, release: 2.6, bright: 700 });
    pipe({ wave: 'flute', frequency: pitch(bass), start, length: SPAN, loud: 0.035 + 0.075 * air, attack: 2.2, release: 3 });

    // Hands
    notes.forEach((note, voice) => {
      const pan = (note % 2 ? 0.34 : -0.34) * (0.5 + chance() * 0.5); // like the two sides of a real organ case
      const held = next.notes.includes(note); // a note that stays is tied over
      for (const [wave, times, loud, from] of STOPS) {
        const open = Math.min(1, Math.max(0, (air - from) / 0.25 + (from === 0 ? 1 : 0)));
        if (!open) continue;
        pipe({
          wave,
          frequency: pitch(note) * times,
          start: start + voice * 0.05 + chance() * 0.04,
          length: SPAN + (held ? 0.6 : 0),
          loud: loud * open * (0.13 + 0.12 * air),
          attack: 2.4 - 1.5 * air,
          release: 2.2,
          pan,
          bright: 1700 + 5200 * air,
        });
      }
    });

    // The moving figure, like light on water
    const spread = [...notes.slice(0, 4), ...notes.slice(0, 4).map((note) => note + 12)].map((note) => note + 12).sort((a, b) => a - b);
    RIPPLE.forEach((step, eighth) => {
      const grown = ripple + ((next.ripple - ripple) * eighth) / RIPPLE.length;
      const loud = 0.115 * grown * ACCENT[eighth];
      if (loud < 0.002) return;
      const at = Math.max(0, start + eighth * (BEAT / 2) + (chance() - 0.5) * 0.024);
      const pan = Math.sin(eighth * 0.8 + n) * 0.6;
      pipe({ wave: 'flute', frequency: pitch(spread[step]), start: at, length: 0.16, loud, attack: 0.03, release: 1.5, pan });
      pipe({ wave: 'flute', frequency: pitch(spread[step]) * 2.001, start: at, length: 0.06, loud: loud * 0.36, attack: 0.02, release: 1, pan: -pan });
    });
  });

  for (const [chord, beat, note, beats] of MELODY) {
    const { air } = CHORDS[chord];
    const start = chord * SPAN + beat * BEAT;
    const length = beats * BEAT;
    pipe({ wave: 'string', frequency: pitch(note) * 1.0014, start, length, loud: 0.058 * air, attack: 0.7, release: 1.8, pan: -0.2, bright: 3800 });
    pipe({ wave: 'string', frequency: pitch(note) * 0.9988, start, length, loud: 0.058 * air, attack: 0.9, release: 1.8, pan: 0.2, bright: 3800 });
    pipe({ wave: 'flute', frequency: pitch(note), start, length, loud: 0.085 * air, attack: 0.4, release: 1.6 });
  }

  return sounds;
}

function space({ context, master }, chance) {
  // Outside the window: a low rush and a faint hiss that swell and sink. Its ends overlap, so the loop has no seam.
  const noise = context.createBuffer(2, 23 * RATE, RATE);
  for (let side = 0; side < 2; side++) {
    const data = noise.getChannelData(side);
    for (let n = 0; n < data.length; n++) data[n] = chance() * 2 - 1;
  }
  for (const [type, frequency, Q, loud, turns] of [['lowpass', 130, 0.5, 0.06, 4], ['bandpass', 420, 0.8, 0.014, 7], ['bandpass', 5200, 0.6, 0.003, 5]]) {
    const source = new AudioBufferSourceNode(context, { buffer: noise, loop: true });
    const level = new GainNode(context, { gain: 0 });
    const steps = 512;
    const total = LENGTH + 10;
    const curve = Float32Array.from({ length: steps }, (_, n) => {
      const t = (n / (steps - 1)) * total;
      const edge = Math.sin((Math.min(1, t / 10, (total - t) / 10) * Math.PI) / 2);
      return loud * edge * (0.65 + 0.35 * Math.sin((t / LENGTH) * turns * 2 * Math.PI));
    });
    level.gain.setValueCurveAtTime(curve, 0, total);
    source.connect(new BiquadFilterNode(context, { type, frequency, Q })).connect(level).connect(master);
    source.start(0);
    source.stop(total);
  }
}

export async function render() {
  const chance = random(1977);
  const echo = hall(new OfflineAudioContext(2, 1, RATE), chance);
  const sounds = score(chance);
  const part = 2 * SPAN;
  const parts = Array.from({ length: LENGTH / part }, (_, n) => {
    const from = n * part;
    const here = stage(from, part + TAIL, echo);
    for (const sound of sounds) if (sound.start >= from && sound.start < from + part) here.pipe(sound);
    return { from, context: here.context };
  });
  const outside = stage(0, LENGTH + TAIL, echo);
  space(outside, chance);
  parts.push({ from: 0, context: outside.context });

  // What rings on after the end is laid over the start, so the piece flows back into itself.
  const size = LENGTH * RATE;
  const sides = [new Float32Array(size), new Float32Array(size)];
  await Promise.all(
    parts.map(async ({ from, context }) => {
      const sound = await context.startRendering();
      sides.forEach((to, side) => sound.getChannelData(side).forEach((value, n) => (to[(from * RATE + n) % size] += value)));
    }),
  );
  return even(sides);
}

/** Brings the loudest moment just under full, and rounds off the peaks. */
function even(sides) {
  let peak = 0;
  for (const side of sides) for (const value of side) peak = Math.max(peak, Math.abs(value));
  const gain = 1.35 / peak;
  for (const side of sides) for (let n = 0; n < side.length; n++) side[n] = 0.89 * Math.tanh(side[n] * gain) / Math.tanh(1.35);
  return sides;
}
