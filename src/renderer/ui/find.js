// Finding words in a chat, away from the page. Case, accents and the kind of quote make no difference.
import { textBlocks } from './markdown.js';

/** Stands between two pieces of text, so nothing is found that runs from one into the other. */
export const GAP = '\0';

const QUOTES = { '‘': "'", '’': "'", '“': '"', '”': '"', 'ς': 'σ' };
const known = new Map();

function plain(char) {
  let to = known.get(char);
  if (to === undefined) {
    to = char.normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC').toLowerCase();
    known.set(char, (to = QUOTES[to] ?? to));
  }
  return to;
}

/** The text to compare. at: where each of its characters was before, or null when they are all still in the same place. */
export function fold(text) {
  let moved = false;
  const folded = text
    .replace(/[^\x00-\x7f]/gu, (char) => {
      const to = plain(char);
      moved ||= to.length !== char.length;
      return to;
    })
    .toLowerCase()
    .replace(/\s/g, ' ');
  if (!moved) return { text: folded, at: null };
  const at = [];
  let from = 0;
  for (const char of text) {
    const size = char < '\x80' ? 1 : plain(char).length;
    for (let n = 0; n < size; n++) at.push(from);
    from += char.length;
  }
  return { text: folded, at: [...at, from] };
}

export const wanted = (query) => fold(query).text.trim();

/** Where `needle` begins in a folded text, every time it is there. */
export function places(text, needle) {
  const found = [];
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length)) found.push(at);
  return found;
}

/** Whether a step's detail says more than its title. */
export const hasDetail = (item) => Boolean(item.detail) && !item.title.includes(item.detail);

/** Whether a step's output is worth showing. "The file … has been updated" is not, next to the lines that changed. */
export const hasOutput = (item) => Boolean(item.output) && !(item.change && item.status === 'ok' && /^(The file|File created)\b.*$/.test(item.output));

/** Everything that can be read in an item, in the order it is on the page. */
function piecesOf(item) {
  if (item.kind === 'user') return [...(item.files ?? []).map((file) => file.name), item.text];
  if (item.kind === 'assistant') return textBlocks(item.text);
  if (item.kind === 'tool') {
    const changed = item.change?.lines.filter((line) => line.kind !== '…').map((line) => line.text) ?? [];
    return [item.title || item.tool, hasDetail(item) ? item.detail : '', ...changed, hasOutput(item) ? item.output : ''];
  }
  return [];
}

/**
 * Counts what is found in the items of a chat. A spot is one of those: { id, n }, the item and which one in it, from 0.
 * It stays the same when messages come in before or after it.
 */
export function createFinder() {
  let needle = '';
  let texts = new WeakMap(); // item -> its folded text. Items are replaced when they change, never written to
  let counts = new WeakMap();

  /** The folded text of an item. Working it out takes much longer than searching it. */
  function read(item) {
    let text = texts.get(item);
    if (text === undefined) texts.set(item, (text = fold(piecesOf(item).join(GAP)).text));
    return text;
  }

  function count(item) {
    if (!needle) return 0;
    let found = counts.get(item);
    if (found === undefined) counts.set(item, (found = places(read(item), needle).length));
    return found;
  }

  return {
    read,
    count,
    get needle() {
      return needle;
    },

    look(query) {
      const next = wanted(query);
      if (next === needle) return false;
      needle = next;
      counts = new WeakMap();
      return true;
    },

    forget() {
      needle = '';
      texts = new WeakMap();
      counts = new WeakMap();
    },

    /** How many there are, and which of those `spot` is. number 0: it is not there (any more). */
    tally(items, spot) {
      let total = 0;
      let number = 0;
      for (const item of items) {
        const here = count(item);
        if (item.id === spot?.id && here) number = total + Math.min(spot.n, here - 1) + 1;
        total += here;
      }
      return { total, number };
    },

    /** The last one up to and including the item `id`, or else the first one after it. */
    near(items, id) {
      const from = items.findIndex((item) => item.id === id);
      for (let i = from < 0 ? items.length - 1 : from; i >= 0; i--) if (count(items[i])) return { id: items[i].id, n: count(items[i]) - 1 };
      const next = items.find(count);
      return next ? { id: next.id, n: 0 } : null;
    },

    /** The next one (by = 1) or the one before (by = -1), round and round. */
    step(items, spot, by) {
      const from = items.findIndex((item) => item.id === spot.id);
      if (from < 0) return null;
      const n = Math.min(spot.n, count(items[from]) - 1) + by;
      if (n >= 0 && n < count(items[from])) return { id: spot.id, n };
      for (let k = 1; k <= items.length; k++) {
        const item = items[(((from + by * k) % items.length) + items.length) % items.length];
        const here = count(item);
        if (here) return { id: item.id, n: by > 0 ? 0 : here - 1 };
      }
      return null;
    },
  };
}
