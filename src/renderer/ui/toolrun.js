// A run of tool steps: one line that opens into every step. A step that is still running always shows.
import { createChange, createCounts } from './change.js';
import { button, h, icon, setIcon, setText } from './dom.js';
import { hasDetail, hasOutput } from './find.js';
import { summarizeSteps } from './words.js';

const OUTPUT_LIMIT = 40_000;
const ON_A_FILE = /^(Read|Edit|MultiEdit|NotebookEdit|Write)$/; // their detail is its path, and their title ends with its name
const STEP_ICON = { running: 'working', ok: 'done', error: 'error' };

function createStep(pictures, links) {
  const mark = h('span', { class: 'step-icon' });
  const doing = h('span');
  const name = h('span');
  const title = h('span', { class: 'step-title' }, doing, name);
  const failed = h('span', { class: 'step-failed' }, 'Failed');
  const counts = createCounts();
  const change = createChange();
  const place = h('span', { tabindex: -1 }); // the name above it leads to the same file
  const detail = h('pre', { class: 'step-detail' }, place);
  const output = h('pre', { class: 'step-output', tabindex: 0 });
  const more = button({ class: 'step-more' });
  const pics = pictures.createShown({ one: [240, 130], few: [160, 96] });
  const el = h('div', { class: 'step' }, h('div', { class: 'step-head' }, mark, title, counts.el, failed), detail, change.el, output, more, pics.el);
  let shown = null;
  let whole = false;

  function showOutput(item) {
    const cut = !whole && item.output.length > OUTPUT_LIMIT;
    setText(output, cut ? item.output.slice(0, OUTPUT_LIMIT) : item.output);
    more.hidden = !cut;
    if (cut) more.textContent = `Show all ${item.output.length.toLocaleString()} characters`;
  }

  more.addEventListener('click', () => {
    whole = true;
    showOutput(shown);
    output.focus();
  });

  return {
    el,
    showAll() {
      whole = true;
      showOutput(shown);
      change.showAll();
    },
    parts: () => [title, detail, change.lines, output].filter((part) => !part.hidden),
    update(item) {
      if (item === shown) return;
      shown = item;
      el.dataset.status = item.status;
      setIcon(mark, STEP_ICON[item.status] ?? 'done');
      const words = item.title || item.tool;
      const cut = ON_A_FILE.test(item.tool) ? words.indexOf(' ') + 1 : words.length;
      setText(doing, words.slice(0, cut));
      setText(name, words.slice(cut));
      failed.hidden = item.status !== 'error';
      detail.hidden = !hasDetail(item);
      setText(place, item.detail);
      counts.set(item.change?.added ?? 0, item.change?.removed ?? 0);
      change.set(item.change);
      output.hidden = !hasOutput(item);
      showOutput(item);
      pics.update(item);
      if (ON_A_FILE.test(item.tool) && item.status !== 'running') links?.find(item, [name, place].map((el) => ({ el, name: item.detail })));
    },
  };
}

/** block: { items: Map<id, tool item>, open: boolean } */
export function createToolRun(block, pictures, { links }) {
  const label = h('span', { class: 'run-label' });
  const failed = h('span', { class: 'run-failed' });
  const counts = createCounts();
  const head = button({ class: 'run-head' }, icon('chevron'), label, counts.el, failed);
  const body = h('div', { class: 'run-steps' });
  const row = pictures.createRow();
  const el = h('div', { class: 'run' }, head, row.el, body);
  const steps = new Map();

  function update() {
    const items = [...block.items.values()];
    const finished = items.filter((item) => item.status !== 'running');
    const errors = finished.filter((item) => item.status === 'error').length;
    head.hidden = finished.length === 0;
    head.setAttribute('aria-expanded', String(block.open));
    el.classList.toggle('open', block.open);
    if (finished.length) setText(label, summarizeSteps(finished));
    const sum = (which) => finished.reduce((total, item) => total + (item.change?.[which] ?? 0), 0);
    counts.set(sum('added'), sum('removed'));
    failed.hidden = errors === 0;
    setText(failed, `${errors} failed`);

    const visible = block.open ? items : items.filter((item) => item.status === 'running');
    const wanted = new Set(visible.map((item) => item.id));
    for (const [id, step] of steps) {
      if (wanted.has(id)) continue;
      step.el.remove();
      steps.delete(id);
    }
    visible.forEach((item, n) => {
      let step = steps.get(item.id);
      if (!step) steps.set(item.id, (step = createStep(pictures, links)));
      step.update(item);
      if (body.children[n] !== step.el) body.insertBefore(step.el, body.children[n] ?? null);
    });
    body.hidden = visible.length === 0;
    row.update(finished, !block.open);
  }

  head.addEventListener('click', () => {
    block.open = !block.open;
    update();
  });
  update();
  return {
    el,
    update,
    parts: (id) => steps.get(id)?.parts(),
    reveal(id, whole) {
      block.open = true;
      update();
      if (whole) steps.get(id).showAll();
    },
  };
}
