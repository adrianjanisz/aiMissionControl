// Marks words on the page without touching the page itself: the browser paints them (CSS Custom Highlight API).
import { GAP, fold, places } from './find.js';

const LEFT_OUT = '.sr, .code-bar, .line-sign, .line-gap, svg';
const BLOCK = 'p, li, h3, h4, h5, h6, th, td, pre, .line, .md';

/** The words in an element, and the text nodes they come from. Paragraphs, points and cells are kept apart. */
function wordsOf(el) {
  const nodes = []; // { node, from }
  let text = '';
  let block = null;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, (node) => {
    if (node.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
    if (node.matches(LEFT_OUT)) return NodeFilter.FILTER_REJECT;
    return node.localName === 'br' ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
  });
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.nodeType !== Node.TEXT_NODE) {
      text += ' ';
      continue;
    }
    const within = node.parentElement.closest(BLOCK);
    if (nodes.length && within !== block) text += GAP;
    block = within;
    nodes.push({ node, from: text.length });
    text += node.data;
  }
  return { text, nodes };
}

/** Every place where `needle` is in these elements. */
export function rangesOf(parts, needle) {
  const ranges = [];
  for (const part of parts) {
    const { text, nodes } = wordsOf(part);
    const folded = fold(text);
    const before = (at) => folded.at?.[at] ?? at;
    let n = 0;
    const nodeWith = (at) => {
      while (nodes[n + 1]?.from <= at) n++;
      return nodes[n];
    };
    for (const at of places(folded.text, needle)) {
      const from = before(at);
      const to = before(at + needle.length);
      const range = document.createRange();
      const start = nodeWith(from);
      range.setStart(start.node, from - start.from);
      const end = nodeWith(to - 1);
      range.setEnd(end.node, to - end.from);
      ranges.push(range);
    }
  }
  return ranges;
}

const all = new Highlight();
const now = new Highlight();
now.priority = 1;
CSS.highlights.set('found', all);
CSS.highlights.set('found-now', now);

/** Marks these, and `current` more strongly. mark([]) takes every mark away. */
export function mark(ranges, current = null) {
  all.clear();
  now.clear();
  for (const range of ranges) if (range !== current) all.add(range);
  if (current) now.add(current);
}
