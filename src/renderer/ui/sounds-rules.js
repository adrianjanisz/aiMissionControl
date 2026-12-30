// When an agent is worth a sound, and which one. No page in here, so it can be tested.
import { awaitsHelpers } from './words.js';

const RANK = { done: 1, error: 2, needs: 3 }; // also the names of the sounds
const TOGETHER = 2; // seconds. What happens within this time of a sound is covered by it

/**
 * Follows the agents one change at a time. hear(agent, { open, watched }) gives 'done', 'needs', 'error' or null.
 * `open` is the id of the chat on screen, and `watched` whether the user has the window in front of them.
 */
export function createEar() {
  const known = new Map(); // id -> how it was last time

  return {
    hear(agent, { open, watched }) {
      const { id, status, elsewhere } = agent;
      const before = known.get(id);
      known.set(id, { status, elsewhere });
      if (!before || before.status === status || !RANK[status]) return null;
      if (elsewhere || before.elsewhere) return null; // the Claude app speaks for itself
      if (status === 'done' && watched && open === id) return null; // they saw it happen
      if (status === 'done' && awaitsHelpers(agent)) return null; // Claude goes on by itself, and is only finished then
      return status;
    },
    forget: (id) => known.delete(id),
  };
}

/** Several at once are one sound: the first, unless a more important one follows. `last` is { kind, at } or null. */
export function isTurn(last, kind, now) {
  return !last || now - last.at >= TOGETHER || RANK[kind] > RANK[last.kind];
}
