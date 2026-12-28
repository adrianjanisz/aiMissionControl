// The title bar: the app's name, how many agents are in each state, and the button for a new one.
import { button, h, icon, setText } from './dom.js';

const COUNTS = [
  { status: 'needs', text: (n) => (n === 1 ? '1 needs you' : `${n} need you`) },
  { status: 'working', text: (n) => `${n} working` },
  { status: 'done', text: (n) => `${n} done` },
  { status: 'error', text: (n) => `${n} stopped` },
];

export function createTitlebar({ store, hidden, onCreate }) {
  const counts = COUNTS.map((entry) => {
    const label = h('span');
    const el = button({ class: 'count', 'data-status': entry.status, hidden: true }, icon(entry.status), label);
    el.addEventListener('click', () => jump(entry.status));
    return { ...entry, el, label };
  });
  const create = button({ class: 'new-agent', title: 'New agent (Ctrl+N)', onclick: onCreate }, icon('plus'), 'New agent');
  const el = h(
    'header',
    { class: 'bar' },
    h('h1', { class: 'bar-name' }, icon('mark'), 'AI Mission Control'),
    h('div', { class: 'bar-counts', role: 'group', 'aria-label': 'Agents by status' }, counts.map((entry) => entry.el)),
    hidden,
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
      if (total) setText(entry.label, entry.text(total));
    }
  }

  store.subscribe((change) => {
    if (change.type === 'agent' || change.type === 'removed') draw();
  });
  draw();
  return { el };
}
