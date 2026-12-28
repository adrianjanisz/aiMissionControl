// The app's own background music, written for Event Horizon: alone in the dark, a slow climb, the whole organ at once,
// and silence again. Runs in a page, because it is played by the browser's audio engine. See music.mjs.

export const RATE = 48_000;
const BEAT = 0.8; // seconds
const BAR = 4 * BEAT;
const TAIL = 14; // the last notes and the room dying away
const PART = 2; // bars played on one thread

// Notes are MIDI numbers: [bass, the four notes above it].
const Fm = [30, [54, 57, 61, 66]];
const Fm9 = [30, [54, 57, 61, 68]];
const D = [26, [54, 57, 62, 66]];
const D7 = [26, [54, 57, 61, 66]];
const A = [33, [52, 57, 61, 64]];
const AonC = [37, [52, 57, 61, 64]];
const E = [28, [52, 56, 59, 64]];
const E4 = [28, [52, 57, 59, 64]];
const Bm = [35, [54, 59, 62, 66]];
const C4 = [25, [54, 56, 61, 66]];
const C = [25, [53, 56, 61, 65]];
const FmonC = [25, [54, 57, 61, 66]];

const BARS = [
  Fm9, Fm9, D7, D7, A, A, E4, E, //       1  alone
  Fm9, Fm, D7, D, AonC, A, E4, E, //      9  something moves
  Fm, D, A, E, Bm, D, AonC, C4, //       17  the melody
  Fm, D, A, E, Bm, D, AonC, C, //        25  it gathers
  D, E, Fm, A, Bm, AonC, D, C, //        33  the climb, the bass rising step by step
  Fm, D, A, E, Bm, D, FmonC, C, //       41  everything
  D, E, Fm9, Fm, //                      49  the top
  Fm9, D7, Bm, C4, //                    53  silence again
];
export const LENGTH = BARS.length * BAR; // seconds, and it flows back into its start

const BREATH = 40; // the last beat of this bar is empty, just before everything comes in
const TOP = 41;
const LAST = 52; // the last bar of the full organ

// How strong each layer is, as [bar, strength] with straight lines in between.
const LAYERS = {
  organ: [[1, 0.08], [9, 0.17], [17, 0.22], [25, 0.36], [33, 0.5], [40, 0.8], [41, 1], [52, 1], [53, 0.1], [57, 0.1]],
  strings: [[1, 0.05], [9, 0.24], [17, 0.38], [25, 0.52], [33, 0.58], [40, 0.95], [41, 1], [52, 1], [53, 0.06], [57, 0.05]],
  choir: [[1, 0], [29, 0], [33, 0.25], [40, 0.7], [41, 1], [52, 1], [53, 0], [57, 0]],
  glass: [[1, 0], [5, 0.16], [9, 0.52], [17, 0.62], [25, 0.68], [33, 0.75], [40, 1], [50, 1], [51, 0], [57, 0]],
  drive: [[1, 0], [21, 0], [25, 0.35], [33, 0.55], [40, 1], [41, 0.95], [50, 0.95], [51, 0], [57, 0]],
};

// The tune, as [bar, beat, note, beats].
const TUNE = [
  // Far off, at half the speed
  [1, 0, 73, 5], [2, 1, 69, 1], [2, 2, 71, 2], [3, 0, 69, 6], [4, 2, 66, 2],
  [5, 0, 76, 5], [6, 1, 73, 1], [6, 2, 69, 2], [7, 0, 71, 7],
  // Whole, for the first time
  [17, 0, 73, 2.5], [17, 2.5, 69, 0.5], [17, 3, 71, 1], [18, 0, 69, 3], [18, 3, 66, 1],
  [19, 0, 76, 2.5], [19, 2.5, 73, 0.5], [19, 3, 74, 1], [20, 0, 71, 4],
  [21, 0, 74, 2.5], [21, 2.5, 78, 0.5], [21, 3, 76, 1], [22, 0, 78, 2], [22, 2, 81, 2],
  [23, 0, 76, 2], [23, 2, 73, 1], [23, 3, 71, 1], [24, 0, 73, 4],
  // Again, with a second voice below it
  [25, 0, 73, 2.5], [25, 2.5, 69, 0.5], [25, 3, 71, 1], [26, 0, 69, 3], [26, 3, 66, 1],
  [27, 0, 76, 2.5], [27, 2.5, 73, 0.5], [27, 3, 74, 1], [28, 0, 71, 4],
  [29, 0, 74, 2.5], [29, 2.5, 78, 0.5], [29, 3, 76, 1], [30, 0, 78, 2], [30, 2, 81, 2],
  [31, 0, 76, 2], [31, 2, 81, 2], [32, 0, 80, 4],
  // Up and up
  [33, 0, 69, 3], [33, 3, 74, 1], [34, 0, 71, 3], [34, 3, 76, 1], [35, 0, 73, 3], [35, 3, 78, 1], [36, 0, 76, 3], [36, 3, 81, 1],
  [37, 0, 78, 3], [37, 3, 83, 1], [38, 0, 81, 3], [38, 3, 85, 1], [39, 0, 81, 2], [39, 2, 86, 2], [40, 0, 85, 1.5], [40, 1.5, 83, 1.5],
  // Everything
  [41, 0, 78, 2.5], [41, 2.5, 76, 0.5], [41, 3, 73, 1], [42, 0, 81, 3], [42, 3, 78, 1],
  [43, 0, 76, 2.5], [43, 2.5, 78, 0.5], [43, 3, 80, 1], [44, 0, 83, 4],
  [45, 0, 86, 2.5], [45, 2.5, 85, 0.5], [45, 3, 83, 1], [46, 0, 81, 2], [46, 2, 78, 2],
  [47, 0, 85, 3], [47, 3, 81, 1], [48, 0, 80, 2], [48, 2, 83, 1], [48, 3, 85, 1],
  [49, 0, 86, 2], [49, 2, 81, 1], [49, 3, 86, 1], [50, 0, 88, 3], [50, 3, 83, 1], [51, 0, 90, 7.4],
  // What is left of it
  [54, 0, 73, 2.5], [54, 2.5, 69, 0.5], [54, 3, 71, 1], [55, 0, 69, 3], [55, 3, 66, 1], [56, 0, 68, 3.5],
];

// Steps through a chord spread over two octaves, in threes against the four of the bar.
const EIGHTHS = [0, 2, 4, 1, 3, 5, 2, 4];
const SIXTEENTHS = [0, 3, 5, 2, 4, 6, 3, 5, 7, 4, 6, 3, 5, 2, 4, 1];

// Loudness of each harmonic, for each kind of sound.
const saw = (count, tilt) => Array.from({ length: count }, (_, n) => 1 / (n + 1) ** tilt);
const WAVES = {
  flute: [1, 0.06, 0.13, 0.015, 0.03],
  principal: [1, 0.62, 0.42, 0.26, 0.17, 0.11, 0.07, 0.05],
  reed: [0.7, 0.8, 0.75, 0.6, 0.5, 0.4, 0.3, 0.24, 0.18, 0.13, 0.1, 0.07],
  pedal: [1, 0.5, 0.28, 0.16, 0.09, 0.05],
  strings: saw(22, 1.05),
  glass: [1, 0.32, 0.1, 0.12, 0.02, 0.04],
};

// Organ stops: [sound, times the written pitch, loudness, how far the organ must be open before it speaks]
const STOPS = [
  ['flute', 1, 0.5, 0],
  ['flute', 2.002, 0.16, 0.08],
  ['principal', 1.0012, 0.3, 0.2],
  ['principal', 2, 0.2, 0.42],
  ['principal', 2.9966, 0.07, 0.6],
  ['principal', 4.004, 0.08, 0.68],
  ['reed', 0.9988, 0.16, 0.74],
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
const when = (bar, beat = 0) => (bar - 1) * BAR + beat * BEAT;

function strength(layer, bar) {
  const points = LAYERS[layer];
  const next = points.findIndex(([at]) => at > bar);
  const [from, a] = points[next - 1];
  const [to, b] = points[next];
  return a + ((b - a) * (bar - from)) / (to - from);
}

/** A stone hall: high notes die within two seconds, low ones hang for six. */
function hall(context, chance) {
  const seconds = 8;
  const buffer = context.createBuffer(2, seconds * RATE, RATE);
  const middle = Float32Array.from({ length: seconds * RATE }, () => chance() * 2 - 1); // what both ears share
  for (let side = 0; side < 2; side++) {
    const data = buffer.getChannelData(side);
    let low = 0;
    let mid = 0;
    for (let n = 0; n < data.length; n++) {
      const t = n / RATE;
      const white = 0.75 * middle[n] + 0.66 * (chance() * 2 - 1);
      low += 0.035 * (white - low);
      mid += 0.3 * (white - mid);
      const swell = Math.min(1, t / 0.06); // the far walls answer a little later
      data[n] = swell * (low * 2.3 * 10 ** ((-3 * t) / 6) + (mid - low) * 1.25 * 10 ** ((-3 * t) / 4.4) + (white - mid) * 0.55 * 10 ** ((-3 * t) / 2.1));
    }
  }
  return buffer;
}

/** A few bars of the piece. Several can play at once, each on its own thread. */
function stage(from, length, { echo, noise }) {
  const context = new OfflineAudioContext(2, Math.ceil(length * RATE), RATE);
  const waves = Object.fromEntries(
    Object.entries(WAVES).map(([name, harmonics]) => {
      const imag = new Float32Array([0, ...harmonics]);
      return [name, context.createPeriodicWave(new Float32Array(imag.length), imag, { disableNormalization: true })];
    }),
  );
  const gain = (value, to) => {
    const node = new GainNode(context, { gain: value });
    node.connect(to);
    return node;
  };

  const cut = new BiquadFilterNode(context, { type: 'highpass', frequency: 26 });
  cut.connect(context.destination);
  const room = new ConvolverNode(context, { buffer: echo });
  room.connect(cut);
  // How far away something stands: its own sound, and what the hall makes of it.
  const places = {
    near: [gain(0.85, cut), gain(0.3, room)],
    hall: [gain(0.55, cut), gain(0.55, room)],
    far: [gain(0.18, cut), gain(0.8, room)],
  };

  // Everything that goes the same way shares one filter and one spot between the ears.
  const ways = new Map();
  function way(place, pan, bright) {
    const key = `${place} ${Math.round(pan * 5)} ${bright && Math.round(Math.log2(bright) * 4)}`;
    if (!ways.has(key)) {
      const spot = new StereoPannerNode(context, { pan: Math.round(pan * 5) / 5 });
      for (const to of places[place]) spot.connect(to);
      let first = spot;
      if (bright) {
        first = new BiquadFilterNode(context, { type: 'lowpass', frequency: bright, Q: 0.4 });
        first.connect(spot);
      }
      ways.set(key, first);
    }
    return ways.get(key);
  }

  // A choir is a string section singing "ah".
  const mouth = new GainNode(context);
  for (const [frequency, Q, loud] of [[720, 4, 1], [1180, 6, 0.6], [2850, 8, 0.32]]) {
    const vowel = new BiquadFilterNode(context, { type: 'bandpass', frequency, Q });
    mouth.connect(vowel).connect(gain(loud, places.far[1]));
    vowel.connect(gain(loud * 0.4, cut));
  }

  // The wind in the pipes is never perfectly steady, and hands on strings even less.
  const wobble = [[0.11, 2.2], [0.17, 2.2], [4.7, 6], [5.3, 7], [5.9, 6]].map(([frequency, cents]) => {
    const depth = new GainNode(context, { gain: cents });
    const wave = new OscillatorNode(context, { frequency });
    wave.connect(depth);
    wave.start();
    return depth;
  });

  const play = {
    tone({ wave, note, times = 1, start, length, loud, to = loud, attack, release, pan = 0, bright = 0, place = 'hall', wind }) {
      const tone = new OscillatorNode(context, { frequency: pitch(note) * times, periodicWave: waves[wave] });
      wobble[wind].connect(tone.detune);
      const level = new GainNode(context, { gain: 0 });
      level.gain.setTargetAtTime(loud, start, attack / 3);
      if (to !== loud) level.gain.setTargetAtTime(to, start + attack, length / 2);
      level.gain.setTargetAtTime(0, start + length, release / 4);
      tone.connect(level).connect(place === 'choir' ? mouth : way(place, pan, bright));
      tone.start(start);
      tone.stop(start + length + release * 2.5);
    },
    /** A very large drum, a long way down. */
    boom({ start, loud }) {
      const skin = new OscillatorNode(context, { frequency: 120 });
      skin.frequency.setValueAtTime(120, start);
      skin.frequency.exponentialRampToValueAtTime(41, start + 0.22);
      const body = new GainNode(context, { gain: 0 });
      body.gain.setTargetAtTime(loud, start, 0.004);
      body.gain.setTargetAtTime(0, start + 0.06, 0.42);
      skin.connect(body);
      for (const to of places.hall) body.connect(to);
      skin.start(start);
      skin.stop(start + 3);
      const hit = new AudioBufferSourceNode(context, { buffer: noise });
      const slap = new GainNode(context, { gain: 0 });
      slap.gain.setTargetAtTime(loud * 0.5, start, 0.003);
      slap.gain.setTargetAtTime(0, start + 0.02, 0.09);
      hit.connect(new BiquadFilterNode(context, { type: 'lowpass', frequency: 420 })).connect(slap);
      for (const to of places.hall) slap.connect(to);
      hit.start(start, 3, 1);
    },
    /** A rush of air that opens up until it is cut off. */
    rush({ start, length, loud }) {
      const air = new AudioBufferSourceNode(context, { buffer: noise, loop: true });
      const band = new BiquadFilterNode(context, { type: 'bandpass', frequency: 250, Q: 0.9 });
      band.frequency.setValueAtTime(250, start);
      band.frequency.exponentialRampToValueAtTime(5200, start + length);
      const level = new GainNode(context, { gain: 0 });
      level.gain.setValueAtTime(loud * 0.01, start);
      level.gain.exponentialRampToValueAtTime(loud, start + length);
      level.gain.setTargetAtTime(0, start + length, 0.03);
      air.connect(band).connect(level);
      for (const to of places.hall) level.connect(to);
      air.start(start);
      air.stop(start + length + 0.4);
    },
  };
  return { context, cut, places, play: (sound) => play[sound.kind]({ ...sound, start: sound.start - from }) };
}

/** Every sound in the piece, and when it starts. */
function score(chance) {
  const sounds = [];
  const add = (kind, sound) => sounds.push({ kind, wind: Math.floor(chance() * 2), ...sound });
  const tone = (sound) => add('tone', sound);
  const bowed = () => 2 + Math.floor(chance() * 3);

  BARS.forEach(([bass, notes], n) => {
    const bar = n + 1;
    const start = when(bar);
    const beats = bar === BREATH ? 3 : bar === LAST ? 3.4 : 4;
    const length = beats * BEAT;
    const same = BARS[n - 1]?.[0] === bass && bar !== TOP; // the bass is still sounding from the bar before
    const [organ, strings, choir, glass, drive] = ['organ', 'strings', 'choir', 'glass', 'drive'].map((layer) => strength(layer, bar));
    const full = bar >= TOP && bar <= LAST;
    const quiet = bar < 17 || bar > LAST;

    // Feet
    const slow = quiet ? 1.2 : 0.25;
    tone({ wave: 'pedal', note: bass + 12, start, length, loud: 0.05 + 0.13 * organ, attack: same ? 0.3 : slow, release: 0.8, bright: 400 + 1400 * organ });
    tone({ wave: 'flute', note: bass + 12, start, length: length + 0.3, loud: 0.07 + 0.04 * organ, attack: slow, release: 1.4 });
    if (bass >= 28 || full) tone({ wave: 'flute', note: bass >= 28 ? bass : bass + 12, start, length, loud: 0.03 + 0.12 * organ, attack: slow, release: 1 });
    if (full) tone({ wave: 'reed', note: bass + 12, times: 1.0015, start, length, loud: 0.055, attack: 0.08, release: 0.5, bright: 1500 });

    // Hands: more stops as it opens, and an octave higher at the top
    const hands = full ? [...notes, ...notes.slice(1).map((note) => note + 12)] : notes;
    hands.forEach((note, voice) => {
      const pan = note % 2 ? 0.36 : -0.36; // like the two sides of a real organ case
      for (const [wave, times, loud, from] of STOPS) {
        const open = from === 0 ? 1 : Math.min(1, Math.max(0, (organ - from) / 0.22));
        if (!open) continue;
        const size = loud * open * (voice > 3 ? 0.6 : 1) * (0.045 + 0.145 * organ);
        tone({ wave, note, times, start: start + chance() * 0.02, length: length + 0.06, loud: size, attack: quiet ? 1.1 : 0.32 - 0.24 * organ, release: 0.5, pan, bright: 1500 + 7500 * organ, place: quiet ? 'far' : 'hall' });
      }
    });

    // Strings and choir, swelling through every bar
    const more = full ? 1 : 1.25;
    notes.forEach((note, voice) => {
      for (const [times, pan] of [[1.0035, -0.7], [0.9968, 0.7], [1.0008, voice % 2 ? 0.25 : -0.25]]) {
        const size = 0.034 * strings * (voice === 0 ? 0.8 : 1);
        tone({ wave: 'strings', note: full && voice > 1 ? note + 12 : note, times, start: start + chance() * 0.05, length: length + 0.15, loud: size, to: size * more, attack: full ? 0.25 : 0.9, release: 1.1, pan, bright: 700 + 4300 * strings ** 1.5, wind: bowed() });
      }
      if (choir > 0.02) {
        for (const times of [1.004, 0.9965]) tone({ wave: 'strings', note: note + 12, times, start: start + chance() * 0.08, length, loud: 0.075 * choir, to: 0.09 * choir, attack: 0.5, release: 0.9, place: 'choir', wind: bowed() });
      }
    });

    // The moving figure: eighths at first, then twice as fast
    const fast = bar >= 25;
    const steps = fast ? SIXTEENTHS : EIGHTHS;
    const up = fast && bar < 37 ? 0 : 12; // it drops down to pick up speed, then climbs back
    const pool = [...notes, ...notes.map((note) => note + 12)].map((note) => note + up).sort((a, b) => a - b);
    steps.forEach((step, at) => {
      const beat = (at * 4) / steps.length;
      if (glass < 0.02 || beat >= beats) return;
      const accent = at % 3 === 0 ? 1 : 0.62;
      const loud = 0.12 * glass * accent * (fast ? 0.8 : 1) * (0.9 + 0.2 * chance());
      const from = Math.max(0, start + beat * BEAT + (chance() - 0.5) * 0.012);
      const pan = Math.sin(at * 0.8 + bar) * 0.6;
      tone({ wave: 'glass', note: pool[step], start: from, length: 0.05, loud, attack: 0.012, release: fast ? 0.9 : 1.5, pan, place: bar < 17 ? 'hall' : 'near' });
      tone({ wave: 'flute', note: pool[step] + 12, times: 1.002, start: from, length: 0.03, loud: loud * 0.28, attack: 0.008, release: 0.45, pan: -pan });
      if (full && at % 2 === 0) tone({ wave: 'principal', note: pool[step], start: from, length: 0.13, loud: 0.028, attack: 0.02, release: 0.25, pan: -pan });
    });

    // Low strings that push it forward
    const pushes = bar >= 37 ? 16 : 8;
    for (let at = 0; at < pushes; at++) {
      const beat = (at * 4) / pushes;
      if (drive < 0.02 || beat >= beats) break;
      const accent = beat % 1 === 0 ? 1 : 0.6;
      for (const times of [1.003, 0.997]) {
        tone({ wave: 'strings', note: bass + 12, times, start: start + beat * BEAT, length: 0.07, loud: 0.062 * drive * accent, attack: 0.02, release: 0.3, pan: times > 1 ? -0.3 : 0.3, bright: 500 + 1500 * drive, place: 'near' });
      }
    }

    // Drums
    if (bar < 5 || bar > LAST) add('boom', { start: start + 0.001, loud: 0.05 });
    if (bar >= 25 && bar < 33 && bar % 2) add('boom', { start, loud: 0.16 });
    if (bar >= 33 && bar < BREATH) for (const beat of bar >= 37 ? [0, 2] : [0]) add('boom', { start: start + beat * BEAT, loud: 0.15 + 0.022 * (bar - 33) });
    if (full && bar < LAST) add('boom', { start, loud: bar === TOP || bar === 49 || bar === 51 ? 0.62 : 0.4 });
    if (full && bar < 51) add('boom', { start: start + 2.5 * BEAT, loud: 0.2 });
  });

  add('rush', { start: when(36), length: 4 * BAR + 3 * BEAT, loud: 0.3 });
  add('rush', { start: when(48), length: BAR, loud: 0.1 });

  for (const [bar, beat, note, beats] of TUNE) {
    const start = when(bar, beat);
    const length = beats * BEAT * 0.98;
    const alone = bar < 9 || bar > LAST;
    const grown = strength('strings', bar);
    if (alone) {
      tone({ wave: 'flute', note, start, length, loud: 0.125, attack: 0.25, release: 1.2, place: 'far' });
      tone({ wave: 'principal', note, times: 1.001, start, length, loud: 0.035, attack: 0.5, release: 1, bright: 2200, place: 'far' });
      continue;
    }
    tone({ wave: 'flute', note, start, length, loud: 0.07 + 0.05 * grown, attack: 0.1, release: 0.8 });
    for (const octave of bar >= 25 ? [-12, 0] : [0]) {
      for (const [times, pan] of [[1.003, -0.45], [0.9972, 0.45], [1.0005, 0]]) {
        tone({ wave: 'strings', note: note + octave, times, start, length, loud: 0.028 + 0.05 * grown ** 2, attack: beats < 1 ? 0.08 : 0.2, release: 0.7, pan, bright: 1800 + 4200 * grown, wind: bowed() });
      }
    }
    if (bar >= 33) tone({ wave: 'reed', note: note - 12, start, length, loud: bar >= TOP ? 0.085 : 0.045, attack: 0.09, release: 0.4, bright: bar >= TOP ? 5200 : 2600 });
    if (bar >= TOP) {
      tone({ wave: 'principal', note, start, length, loud: 0.12, attack: 0.05, release: 0.4 });
      tone({ wave: 'principal', note, times: 2.001, start, length, loud: 0.04, attack: 0.05, release: 0.4 });
      for (const times of [1.004, 0.996]) tone({ wave: 'strings', note, times, start, length, loud: 0.13, attack: 0.2, release: 0.7, place: 'choir', wind: bowed() });
    }
  }
  return sounds;
}

/** Outside the window: a low rush and a faint hiss that swell and sink. Its ends overlap, so the loop has no seam. */
function outside({ context, places }, noise) {
  for (const [type, frequency, Q, loud, turns] of [['lowpass', 130, 0.5, 0.05, 4], ['bandpass', 420, 0.8, 0.02, 7], ['bandpass', 4200, 0.5, 0.0045, 5]]) {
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
    source.connect(new BiquadFilterNode(context, { type, frequency, Q })).connect(level);
    for (const to of places.hall) level.connect(to);
    source.start(0);
    source.stop(total);
  }
}

export async function render() {
  const chance = random(1977);
  const maker = new OfflineAudioContext(2, 1, RATE);
  const echo = hall(maker, chance);
  const noise = maker.createBuffer(2, 23 * RATE, RATE);
  for (let side = 0; side < 2; side++) {
    const data = noise.getChannelData(side);
    for (let n = 0; n < data.length; n++) data[n] = chance() * 2 - 1;
  }

  const sounds = score(chance);
  const part = PART * BAR;
  const parts = Array.from({ length: BARS.length / PART }, (_, n) => {
    const from = n * part;
    // The rush lasts longer than a part, so a part goes on until its last sound is over.
    const mine = sounds.filter((sound) => sound.start >= from - 0.0001 && sound.start < from + part - 0.0001);
    const end = Math.max(...mine.map((sound) => sound.start + (sound.length ?? 0)));
    const here = stage(from, end - from + TAIL, { echo, noise });
    for (const sound of mine) here.play({ ...sound, start: Math.max(from, sound.start) });
    return { from, context: here.context };
  });
  const around = stage(0, LENGTH + TAIL, { echo, noise });
  outside(around, noise);
  parts.push({ from: 0, context: around.context });

  // What rings on after the end is laid over the start, so the piece flows back into itself.
  const size = Math.round(LENGTH * RATE);
  const sides = [new Float32Array(size), new Float32Array(size)];
  await Promise.all(
    parts.map(async ({ from, context }) => {
      const sound = await context.startRendering();
      const first = Math.round(from * RATE);
      for (let side = 0; side < 2; side++) {
        const data = sound.getChannelData(side);
        const to = sides[side];
        for (let n = 0, at = first; n < data.length; n++, at++) to[at < size ? at : at - size] += data[n];
      }
    }),
  );
  return level(sides);
}

const LOUDEST = 0.27; // average level of the loudest three seconds
const KNEE = 0.62; // peaks above this are rounded off

function level(sides) {
  const window = 3 * RATE;
  let loudest = 0;
  for (let at = 0; at + window <= sides[0].length; at += RATE) {
    let sum = 0;
    for (const side of sides) for (let n = at; n < at + window; n += 4) sum += side[n] ** 2;
    loudest = Math.max(loudest, Math.sqrt(sum / (window / 2)));
  }
  const gain = LOUDEST / loudest;
  const room = 0.93 - KNEE;
  for (const side of sides) {
    for (let n = 0; n < side.length; n++) {
      const value = side[n] * gain;
      const over = Math.abs(value) - KNEE;
      side[n] = over > 0 ? Math.sign(value) * (KNEE + room * Math.tanh(over / room)) : value;
    }
  }
  return sides;
}
