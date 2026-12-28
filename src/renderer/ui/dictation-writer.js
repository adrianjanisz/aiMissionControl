// Writes down what is being said while it is being said.
// Finished pieces are written once and stay. The piece still being spoken is written again every second or so.
import { createSegments } from './dictation-segments.js';
import { append, tidy } from './dictation-text.js';

const AGAIN = 0.7; // seconds of new sound before the open piece is worth another look

/**
 * transcribe(samples, { after }) resolves to { text, silence, sureness }.
 * onText(settled, open) gets the text so far. `live` false leaves out the open piece, for slow computers.
 */
export function createWriter({ transcribe, before = '', onText = () => {}, live = () => true }) {
  const waiting = []; // pieces that are complete
  const segments = createSegments({ onPiece: (piece) => waiting.push(piece) });
  let settled = '';
  let glance = null; // the last look at the open piece: { heard, size, text }
  let busy = null; // the promise of the work under way
  let ending = false;
  let stopped = false;
  let broken = false; // the model gave up, so do not ask it again until the end

  async function write({ samples, voiced }) {
    const reply = await transcribe(samples, { after: `${before} ${settled}`.trim() });
    return tidy(reply.text, { ...reply, voiced });
  }

  function worthALook() {
    const fresh = segments.heard - (glance?.heard ?? 0);
    return !ending && segments.heard > 0.4 && (fresh >= AGAIN || (fresh > 0 && segments.resting)) && live();
  }

  async function work() {
    while (!stopped) {
      if (waiting.length) {
        const piece = waiting[0];
        // Nothing was said since the last look, so that text is already right.
        const text = glance?.size === piece.samples.length ? glance.text : await write(piece);
        if (stopped) return;
        waiting.shift();
        glance = null;
        settled = append(settled, text, piece.overlap);
        onText(settled, '');
      } else if (worthALook()) {
        const piece = segments.open;
        const text = await write(piece);
        if (stopped) return;
        glance = { heard: piece.voiced, size: piece.samples.length, text };
        if (!waiting.length) onText(settled, append(settled, text, piece.overlap).slice(settled.length).trim());
      } else return;
    }
  }

  function kick() {
    busy ??= work().finally(() => (busy = null));
    return busy;
  }

  return {
    /** What is written and will not change any more. */
    get text() {
      return settled;
    },
    /** True while someone is speaking. */
    get isHearing() {
      return segments.heard > 0 && !segments.resting;
    },
    push(samples) {
      segments.push(samples);
      if (!broken) kick().catch(() => (broken = true)); // finish() tries the same piece again
    },
    /** Resolves to the whole text once everything is written. */
    async finish() {
      ending = true;
      segments.finish();
      await busy?.catch(() => {});
      await kick();
      return settled;
    },
    stop() {
      stopped = true;
    },
  };
}
