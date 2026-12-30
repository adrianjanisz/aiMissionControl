// Which chats fit what was typed, away from the page. The letters have to be there in the same order, not side by side:
// "ffm" finds "Fantasy football matchup". Case and accents make no difference, see find.js.
import { fold, wanted } from './find.js';
import { baseName } from './words.js';

const START = 9; // a letter at the beginning of a word
const NEXT = 10; // a letter right behind the one before it, so a piece of a word beats the first letters of several
const LOOSE = -6; // any other letter
const APART = 0.05; // for every letter in between
const FOLDER = 0.6; // what a folder's name counts, next to the chat's own
const NOISE = 0.5; // what fits this much worse than the best one only has the letters by accident

const LETTER = /[\p{L}\p{N}]/u;

/** Whether a word begins here. "karambitSkins" is two of them. */
function begins(text, at) {
  const [before, here] = [text[at - 1] ?? '', text[at] ?? ''];
  return LETTER.test(here) && (!LETTER.test(before) || (/\p{Ll}/u.test(before) && /\p{Lu}/u.test(here)));
}

/** A name, ready to be compared with a word many times. */
function readable(name) {
  const { text, at } = fold(name);
  return { text, starts: Array.from(text, (_, n) => begins(name, at ? at[n] : n)) };
}

/** How well a word fits the best way its letters can be found in a name. 0: not at all. */
function fit(word, { text, starts }) {
  let ends = []; // how well the letters so far fit when the last one of them is here
  for (let n = 0; n < word.length; n++) {
    const next = [];
    let before = n === 0 ? 0 : -Infinity; // the best of those that ended further back
    for (let k = 0; k < text.length; k++) {
      const alone = before + (starts[k] ? START : LOOSE) + (n === 0 && k === 0 ? 1 : 0);
      next[k] = text[k] === word[n] ? Math.max(alone, (ends[k - 1] ?? -Infinity) + NEXT) : -Infinity;
      if (n > 0) before = Math.max(before - APART, ends[k]);
    }
    ends = next;
  }
  return Math.max(0, ...ends);
}

/** The newest first, and the hidden ones after all others. */
const byUse = (a, b) => (b.usedAt || b.createdAt || 0) - (a.usedAt || a.createdAt || 0);
const hiddenLast = (a, b) => Boolean(a.hidden) - Boolean(b.hidden);

/** The chats that fit, the best first, or all of them when nothing was typed. chats: { id, name, cwd, usedAt, createdAt, hidden } */
export function rankChats(chats, query) {
  const words = wanted(query).split(' ').filter(Boolean);
  if (!words.length) return [...chats].sort((a, b) => hiddenLast(a, b) || byUse(a, b));
  const found = [];
  for (const chat of chats) {
    const [name, folder] = [readable(chat.name), readable(baseName(chat.cwd))];
    const fits = words.map((word) => {
      const [here, there] = [fit(word, name), fit(word, folder)];
      return { well: Math.max(here, there), score: Math.max(here, FOLDER * there), whole: name.text.includes(word) || folder.text.includes(word) };
    });
    if (!fits.every(({ well }) => well > 0)) continue;
    const sum = (key) => fits.reduce((total, one) => total + one[key], 0);
    found.push({ chat, well: sum('well'), score: sum('score'), whole: fits.every(({ whole }) => whole) });
  }
  const least = NOISE * Math.max(0, ...found.map(({ well }) => well));
  return found
    .filter(({ well, whole }) => whole || well >= least)
    .sort((a, b) => hiddenLast(a.chat, b.chat) || b.score - a.score || byUse(a.chat, b.chat))
    .map(({ chat }) => chat);
}
