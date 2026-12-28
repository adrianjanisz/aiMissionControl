// Turns what the model heard into text that fits where it goes.

// What Whisper tends to write when it is given silence or noise.
const INVENTED = /^(?:thank you(?: (?:so|very) much)?|thanks(?: for watching)?|thank you for watching|please subscribe|bye(?:[ -]bye)?|you|okay|oh|so|the|i|uh|um|hmm?)$/;
const SOUNDS = /\s*(?:\[[^\]]*\]|\((?:[^)]*\b(?:music|playing|applause|laugh\w*|silence|noise|clicking|clears throat|cough\w*|sigh\w*|breath\w*|blank|inaudible|indistinct|static|beep\w*|buzz\w*)\b[^)]*)\)|\*[^*]+\*|♪[^♪]*♪?)/gi;

const plain = (word) => word.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');
const words = (text) => text.split(/\s+/).filter(Boolean);

/** The model can get stuck and write the same few words over and over. One copy is enough. */
function unstick(text) {
  const list = words(text);
  for (let size = 1; size <= 12; size++) {
    const times = size === 1 ? 6 : 4;
    for (let at = 0; at + size * times <= list.length; at++) {
      const same = (n) => plain(list[n]) === plain(list[n + size]);
      let end = at;
      while (end + size < list.length && same(end)) end++;
      if (end - at >= size * (times - 1)) list.splice(at + size, end - at);
    }
  }
  return list.join(' ');
}

/** The words of one piece, or '' if it was not really speech. `silence` and `sureness` are how the model rates it, 0 to 1. */
export function tidy(text, { silence = 0, sureness = 1, voiced = Infinity } = {}) {
  const clean = unstick(text.replace(SOUNDS, ' ').replace(/\s+/g, ' ').trim());
  if (!/[\p{L}\p{N}]/u.test(clean)) return '';
  if (silence > 0.6 && sureness < 0.45) return '';
  const invented = INVENTED.test(words(clean).map(plain).join(' '));
  if (invented && (silence > 0.3 || sureness < 0.5 || voiced < 0.2)) return '';
  return clean;
}

/** A cut in the middle of a sentence gets a full stop that does not belong there. */
const follow = (before, next) => `${/^\p{Ll}/u.test(next) ? before.replace(/([^.])\.$/, '$1') : before} ${next}`;

/** Adds the next piece. With `overlap`, its first words may be the last ones over again. */
export function append(before, next, overlap = false) {
  if (!before || !next) return before || next;
  if (!overlap) return follow(before, next);
  const left = words(before);
  const right = words(next);
  // Look for the longest run of words that both have around the cut, a word or two off either end.
  let best = { size: 0 };
  for (let drop = 0; drop <= 2; drop++) {
    for (let skip = 0; skip <= 2; skip++) {
      for (let size = Math.min(8, left.length - drop, right.length - skip); size > best.size; size--) {
        const from = left.length - drop - size;
        let same = 0;
        while (same < size && plain(left[from + same]) === plain(right[skip + same])) same++;
        if (same === size && size > drop + skip - 1) best = { size, drop, skip };
      }
    }
  }
  if (!best.size) return follow(before, next);
  // The piece before was cut off in the middle, the next one knows how it goes on.
  return [...left.slice(0, left.length - best.drop - best.size), ...right.slice(best.skip)].join(' ');
}

// Words that only have a capital because the model takes every start for a new sentence. A name keeps its own.
const COMMON = new Set(
  ('a an the and or but so to of in on at by for from with without about as if when while where which who what why how that this these those it its ' +
    'he she we you they there here then also just not no yes please is are was be do does did can could should would will have has make add use put ' +
    'change open close fix write find look go get give show tell let start stop check run after before because my your our their his her').split(' '),
);

/** Fits the words between what stands before and after the caret. */
export function fit(text, left, right) {
  let added = text;
  const midSentence = /[\p{L}\p{N},;][ \t]*$/u.test(left);
  if (midSentence && COMMON.has(plain(words(text)[0] ?? ''))) added = added[0].toLowerCase() + added.slice(1);
  const goesOn = /^\s*[\p{Ll},;:.!?)]/u.test(right);
  if (goesOn) added = added.replace(/\.$/, '');
  if (left && !/[\s([{"“‘/]$/u.test(left)) added = ` ${added}`;
  if (right && !/^[\s,.;:!?)\]}"”’]/u.test(right)) added += ' ';
  return added;
}
