// The lines an edit took out of a file and put in.
import { button, h, setText } from './dom.js';

const FIRST = 40; // lines that are shown at first
const NAMES = { '+': 'added', '-': 'removed', ' ': 'kept' };
const SIGNS = { '+': '+', '-': '\u2212', ' ': '' };

/** "+12 −3" */
export function createCounts() {
  const added = h('span', { class: 'added' });
  const removed = h('span', { class: 'removed' });
  const el = h('span', { class: 'counts', hidden: true }, added, removed);
  return {
    el,
    set(plus, minus) {
      el.hidden = plus + minus === 0;
      added.hidden = plus === 0;
      removed.hidden = minus === 0;
      setText(added, `+${plus.toLocaleString()}`);
      setText(removed, `\u2212${minus.toLocaleString()}`);
    },
  };
}

function drawLine({ kind, text }) {
  if (kind === '…') return h('div', { class: 'line-gap' }, text || '⋯');
  return h('div', { class: `line ${NAMES[kind]}` }, h('span', { class: 'line-sign' }, SIGNS[kind]), h('span', { class: 'line-text' }, text));
}

export function createChange() {
  const lines = h('div', { class: 'change-lines' });
  const more = button({ class: 'step-more', hidden: true });
  const el = h('div', { class: 'change', hidden: true }, lines, more);
  let shown;
  let whole = false;

  function draw() {
    const all = shown?.lines ?? [];
    // A button for one or two more lines would take as much room as those lines.
    const cut = !whole && all.length > FIRST + 4;
    lines.replaceChildren(...(cut ? all.slice(0, FIRST) : all).map(drawLine));
    more.hidden = !cut;
    const complete = all.at(-1)?.kind !== '…'; // a very large change does not come with all its lines
    if (cut) setText(more, complete ? `Show all ${all.length.toLocaleString()} lines` : 'Show more lines');
  }

  function showAll() {
    if (whole || more.hidden) return;
    whole = true;
    draw();
  }

  more.addEventListener('click', () => {
    const next = lines.childElementCount;
    showAll();
    const line = lines.children[next];
    line.tabIndex = -1;
    line.focus({ preventScroll: true }); // the button is gone, so go on reading where it was
  });

  return {
    el,
    lines,
    showAll,
    set(change) {
      if (change === shown) return;
      shown = change;
      el.hidden = !change;
      draw();
    },
  };
}
