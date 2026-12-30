// The title bar: the app's name, how many agents are in each state, the Claude limits, and the buttons that find a chat and make a new agent.
import { button, h, icon, setText } from './dom.js';

const COUNTS = [
  { status: 'needs', word: (n) => (n === 1 ? 'needs you' : 'need you') },
  { status: 'working', word: () => 'working' },
  { status: 'done', word: () => 'done' },
  { status: 'error', word: () => 'stopped' },
];
const STEPS = 6; // how often the bar can give something up to make room, see limits.css

export function createTitlebar({ store, hidden, limits, onFind, onCreate }) {
  const counts = COUNTS.map((entry) => {
    const number = h('span');
    const word = h('span', { class: 'count-word' });
    const el = button({ class: 'count', 'data-status': entry.status, hidden: true }, icon(entry.status), h('span', null, number, word));
    el.addEventListener('click', () => jump(entry.status));
    return { ...entry, el, number, wordEl: word };
  });
  const find = button({ class: 'icon-btn small bar-find', 'aria-label': 'Find a chat', title: 'Find a chat (Ctrl+K)', onclick: onFind }, icon('search'));
  find.addEventListener('mousedown', (event) => event.preventDefault()); // the message box has the focus back afterwards
  const create = button({ class: 'new-agent', title: 'New agent (Ctrl+N)', onclick: onCreate }, icon('plus'), h('span', null, 'New agent'));
  const states = h('div', { class: 'bar-counts', role: 'group', 'aria-label': 'Agents by status' }, counts.map((entry) => entry.el));
  const el = h(
    'header',
    { class: 'bar' },
    h('h1', { class: 'bar-name' }, icon('mark'), h('span', null, 'AI Mission Control')),
    states,
    hidden,
    limits,
    find,
    create,
  );

  /** Goes to the next agent in this state after the one that is open. */
  function jump(status) {
    const all = [...store.agents.values()];
    const at = all.findIndex((agent) => agent.id === store.selected);
    const next = [...all.slice(at + 1), ...all.slice(0, at + 1)].find((agent) => agent.status === status);
    if (next) store.select(next.id);
  }

  function draw() {
    const totals = {};
    for (const agent of store.agents.values()) totals[agent.status] = (totals[agent.status] ?? 0) + 1;
    for (const entry of counts) {
      const total = totals[entry.status] ?? 0;
      entry.el.hidden = total === 0;
      if (!total) continue;
      setText(entry.number, String(total));
      setText(entry.wordEl, ` ${entry.word(total)}`);
      entry.el.title = `${total} ${entry.word(total)}`;
    }
  }

  /** Gives up as little as it takes for everything to fit, and keeps a piece free to move the window by. */
  function fit() {
    for (let step = 0; step <= STEPS; step++) {
      el.className = ['bar', ...Array.from({ length: step }, (_, n) => `tight-${n + 1}`)].join(' ');
      if (states.scrollWidth <= states.clientWidth) return;
    }
  }

  store.subscribe((change) => {
    if (change.type === 'agent' || change.type === 'removed') draw();
  });
  draw();
  const sizes = new ResizeObserver(fit);
  for (const part of [el, hidden, limits, ...counts.map((entry) => entry.el)]) sizes.observe(part);
  return { el };
}
