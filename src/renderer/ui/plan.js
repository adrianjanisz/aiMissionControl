// A plan to approve: read it, choose how freely Claude may work from here on, and let it start. Or say what should change.
import { button, h, setText } from './dom.js';
import { createMarkdown } from './markdown.js';
import { MODES } from './words.js';

/** answer() takes what bridge.respond() does. Gives back the parts createRequest() puts together. */
export function createPlan(pending, answer) {
  const text = createMarkdown();
  text.finish(pending.plan || 'Claude did not write its plan down here. Look at the end of the conversation.');
  const plan = h('div', { class: 'plan-text' }, text.el);

  const mode = h(
    'select',
    { class: 'select', 'aria-label': 'Permissions from here on', 'aria-describedby': `plan-about-${pending.id}` },
    MODES.filter((entry) => entry.value !== 'plan').map((entry) => h('option', { value: entry.value }, entry.label)),
  );
  mode.value = pending.next;
  const about = h('p', { class: 'plan-about', id: `plan-about-${pending.id}` });
  const explainMode = () => setText(about, MODES.find((entry) => entry.value === mode.value)?.about ?? '');
  mode.addEventListener('change', explainMode);
  explainMode();

  const start = button({ class: 'btn primary', onclick: () => answer({ allow: true, mode: mode.value }) }, 'Start');
  const change = h('input', { class: 'field', type: 'text', maxlength: 2_000, placeholder: 'What should change', 'aria-label': 'What should change in the plan, optional' });
  const sayNo = () => answer(change.value.trim() ? { allow: false, message: change.value.trim() } : { allow: false });
  change.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    if (change.value.trim()) sayNo();
  });

  return {
    look: 'plan',
    title: pending.title,
    body: [plan],
    actions: [
      h('div', { class: 'ask-row' }, start, mode, about),
      h('div', { class: 'ask-row' }, change, button({ class: 'btn', onclick: sayNo }, 'Keep planning')),
    ],
    initial: null,
  };
}
