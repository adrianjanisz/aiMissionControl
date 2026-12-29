// A run of tool steps: one line that opens into every step. A step that is still running always shows.
import { button, h, icon, setIcon, setText } from './dom.js';
import { summarizeSteps } from './words.js';

const OUTPUT_LIMIT = 40_000;
const STEP_ICON = { running: 'working', ok: 'done', error: 'error' };

function createStep(pictures) {
  const mark = h('span', { class: 'step-icon' });
  const title = h('span', { class: 'step-title' });
  const failed = h('span', { class: 'step-failed' }, 'Failed');
  const detail = h('pre', { class: 'step-detail' });
  const output = h('pre', { class: 'step-output', tabindex: 0 });
  const more = button({ class: 'step-more' });
  const pics = pictures.createShown({ one: [240, 130], few: [160, 96] });
  const el = h('div', { class: 'step' }, h('div', { class: 'step-head' }, mark, title, failed), detail, output, more, pics.el);
  let shown = null;
  let whole = false;

  function showOutput(item) {
    const cut = !whole && item.output.length > OUTPUT_LIMIT;
    setText(output, cut ? item.output.slice(0, OUTPUT_LIMIT) : item.output);
    more.hidden = !cut;
    if (cut) more.textContent = `Show all ${item.output.length.toLocaleString()} characters`;
  }

  function showAll() {
    whole = true;
    showOutput(shown);
  }

  more.addEventListener('click', () => {
    showAll();
    output.focus();
  });

  return {
    el,
    showAll,
    parts: () => [title, detail, output].filter((part) => !part.hidden),
    update(item) {
      if (item === shown) return;
      shown = item;
      el.dataset.status = item.status;
      setIcon(mark, STEP_ICON[item.status] ?? 'done');
      setText(title, item.title || item.tool);
      failed.hidden = item.status !== 'error';
      detail.hidden = !item.detail || item.title.includes(item.detail);
      setText(detail, item.detail);
      output.hidden = !item.output;
      showOutput(item);
      pics.update(item);
    },
  };
}

/** block: { items: Map<id, tool item>, open: boolean } */
export function createToolRun(block, pictures) {
  const label = h('span', { class: 'run-label' });
  const failed = h('span', { class: 'run-failed' });
  const head = button({ class: 'run-head' }, icon('chevron'), label, failed);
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
      if (!step) steps.set(item.id, (step = createStep(pictures)));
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
    reveal(id) {
      block.open = true;
      update();
      steps.get(id).showAll();
    },
  };
}
