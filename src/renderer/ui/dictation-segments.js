// Finds the speech in a stream of sound and cuts it into pieces the model can take, always inside a pause if there is one.
// Works on plain numbers, so it can be tested without a microphone.
export const RATE = 16_000; // samples per second

const FRAME = 512; // samples looked at together: 32 ms
const frames = (seconds) => Math.round((seconds * RATE) / FRAME);
const seconds = (count) => (count * FRAME) / RATE;

const LEAD = frames(0.4); // kept from before the first sound, so soft beginnings are not lost
const TAIL = frames(0.35); // kept after the last sound
const ONSET = 3; // this many loud frames in a row are speech. Fewer are a click
const LONGEST_GAP = frames(0.9); // quiet beyond this is left out, so long pauses cost nothing

// A piece ends at a pause once it is long enough to make sense on its own.
const PAUSE = frames(0.6);
const LONG_PAUSE = frames(2);
const ENOUGH = frames(11);
const ENOUGH_FOR_LONG_PAUSE = frames(2.5);
const MOST = frames(25); // the model hears 30 seconds at a time
const OVERLAP = frames(1); // heard twice when there was no pause to cut in

/** How loud, in decibels below the loudest possible sound. */
export function loudness(samples) {
  let sum = 0;
  for (const value of samples) sum += value * value;
  return 10 * Math.log10(sum / Math.max(1, samples.length) + 1e-10);
}

function join(list) {
  const all = new Float32Array(list.length * FRAME);
  list.forEach((frame, n) => all.set(frame.samples, n * FRAME));
  return all;
}

/** Keeps track of how loud the room is when nobody speaks: the quietest moment of the last eight seconds. */
function createRoom() {
  const block = frames(1);
  let quietest = [];
  let current = Infinity;
  let count = 0;
  return (level) => {
    current = Math.min(current, level);
    const floor = Math.min(current, ...quietest);
    if (++count === block) {
      quietest = [...quietest, current].slice(-7);
      current = Infinity;
      count = 0;
    }
    // Very soft sounds never count as speech, and loud ones always do.
    return Math.min(-32, Math.max(-52, floor + 9));
  };
}

/** onPiece({ samples, voiced, overlap }): `voiced` is seconds of sound, `overlap` means it starts with words from the piece before. */
export function createSegments({ onPiece }) {
  const threshold = createRoom();
  let rest = new Float32Array(0); // less than a frame, waiting for more
  let before = []; // the quiet just before speech
  let open = null; // { frames, end, voiced, overlap }: `end` is just past the last loud frame
  let streak = 0;
  let quiet = 0;

  function piece(list, voiced, overlap) {
    return { samples: join(list), voiced: seconds(voiced), overlap };
  }

  function closeAtPause() {
    const { frames: list, end, voiced, overlap } = open;
    before = list.slice(end + TAIL).slice(-LEAD);
    open = null;
    quiet = streak = 0;
    onPiece(piece(list.slice(0, end + TAIL), voiced, overlap));
  }

  /** Too long without a proper pause: cut at the best place there is. */
  function closeByForce() {
    const list = open.frames;
    let best = null;
    for (let from = frames(8), n = from; n <= list.length; n++) {
      if (n < list.length && !list[n].loud) continue;
      if (n - from >= 5 && (!best || n - from >= best.length)) best = { length: n - from, at: (from + n) >> 1 };
      from = n + 1;
    }
    let first;
    let second;
    if (best) {
      first = list.slice(0, best.at);
      second = list.slice(best.at);
    } else {
      // No gap at all. Take the softest moment and let both pieces hear what is around it.
      let at = list.length - frames(4);
      const softness = (n) => list[n - 1].level + list[n].level + list[n + 1].level;
      for (let n = list.length - frames(8); n < list.length - frames(2); n++) if (softness(n) < softness(at)) at = n;
      first = list.slice(0, at + (OVERLAP >> 1));
      second = list.slice(at - (OVERLAP >> 1));
    }
    const loud = (part) => part.filter((frame) => frame.loud).length;
    const { overlap } = open;
    open = { frames: second, end: second.findLastIndex((frame) => frame.loud) + 1, voiced: loud(second), overlap: !best };
    onPiece(piece(first, loud(first), overlap));
  }

  function take(samples) {
    const level = loudness(samples);
    const frame = { samples, level, loud: level > threshold(level) };
    streak = frame.loud ? streak + 1 : 0;
    if (!open) {
      before.push(frame);
      if (streak < ONSET) {
        if (before.length > LEAD) before.shift();
        return;
      }
      open = { frames: before, end: before.length, voiced: streak, overlap: false };
      before = [];
      quiet = 0;
      return;
    }
    if (frame.loud && (quiet < 8 || streak >= ONSET)) {
      open.frames.push(frame);
      open.end = open.frames.length;
      open.voiced++;
      quiet = 0;
    } else {
      quiet++;
      open.frames.push(frame);
      // Drop from the middle of a long gap, so its end still leads into the next word.
      if (open.frames.length - open.end > LONGEST_GAP) open.frames.splice(open.end + TAIL, 1);
    }
    const length = open.frames.length;
    if ((quiet >= PAUSE && length >= ENOUGH) || (quiet >= LONG_PAUSE && length >= ENOUGH_FOR_LONG_PAUSE)) closeAtPause();
    else if (length >= MOST) closeByForce();
  }

  return {
    push(samples) {
      const all = new Float32Array(rest.length + samples.length);
      all.set(rest);
      all.set(samples, rest.length);
      let at = 0;
      for (; at + FRAME <= all.length; at += FRAME) take(all.slice(at, at + FRAME));
      rest = all.slice(at);
    },
    /** What has been said since the last piece, or null. */
    get open() {
      return open && piece(open.frames.slice(0, open.end + TAIL), open.voiced, open.overlap);
    },
    /** Seconds of sound in the open piece. Cheap, for deciding whether to look at it again. */
    get heard() {
      return open ? seconds(open.voiced) : 0;
    },
    /** True in a pause, when the open piece is as complete as it will be if nothing more is said. */
    get resting() {
      return open !== null && quiet >= TAIL;
    },
    /** Nothing more is coming. */
    finish() {
      if (rest.length) take(Float32Array.from({ length: FRAME }, (_, n) => rest[n] ?? 0));
      rest = new Float32Array(0);
      if (open) closeAtPause();
    },
  };
}
