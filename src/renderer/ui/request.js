// What an agent is waiting for: a permission to give or questions to answer.
import { button, explain, h, icon, setText } from './dom.js';
import { createPlan } from './plan.js';

// A click or key press this soon after a request appears was aimed at whatever was there before it.
const SETTLE = 500;

// Characters that can hide or reorder part of a command. They are spelled out instead.
const HIDDEN_CHARS =
  /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u061C\u115F\u1160\u180E\u200B-\u200F\u2028-\u202E\u2060-\u206F\u3164\uFEFF\uFFA0\u{E0000}-\u{E007F}]/gu;

function exactText(text) {
  const piece = document.createDocumentFragment();
  const clean = text.replace(/\r\n/g, '\n');
  let at = 0;
  for (const found of clean.matchAll(HIDDEN_CHARS)) {
    const code = found[0].codePointAt(0).toString(16).toUpperCase().padStart(4, '0');
    piece.append(clean.slice(at, found.index), h('span', { class: 'ask-hidden', title: 'A hidden character' }, `U+${code}`));
    at = found.index + found[0].length;
  }
  piece.append(clean.slice(at));
  return piece;
}

function permission(pending, answer) {
  const lines = pending.detail.split('\n').length;
  const detail = h('pre', { class: 'ask-detail', tabindex: 0, 'aria-label': 'Exactly what it wants to do' }, exactText(pending.detail));
  const more = h('p', { class: 'ask-more', hidden: true });
  const measure = () => {
    const rest = detail.scrollHeight - detail.clientHeight - detail.scrollTop;
    const scrolls = detail.scrollHeight - detail.clientHeight > 2;
    more.hidden = !scrolls;
    const size = lines > 1 ? `${lines} lines` : `${pending.detail.length.toLocaleString()} characters`;
    if (scrolls) setText(more, rest > 2 ? `${size}. Scroll down for the rest` : size);
  };
  detail.addEventListener('scroll', measure, { passive: true });
  // On the next frame, because the line this shows makes the conversation above it smaller.
  new ResizeObserver(() => requestAnimationFrame(measure)).observe(detail);

  const note = h('input', { class: 'field', type: 'text', maxlength: 500, placeholder: 'What to do instead (optional)', 'aria-label': 'What to do instead, optional' });
  const allow = button({ class: pending.careful ? 'btn' : 'btn primary' }, 'Allow');
  const always = pending.canAlways && button({ class: 'btn' }, 'Allow for this chat');
  const deny = button({ class: pending.careful ? 'btn strong' : 'btn' }, 'Deny');
  const sayNo = () => answer(note.value.trim() ? { allow: false, message: note.value.trim() } : { allow: false });
  allow.addEventListener('click', () => answer({ allow: true }));
  if (always) always.addEventListener('click', () => answer({ allow: true, always: true }));
  deny.addEventListener('click', sayNo);
  note.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    if (note.value.trim()) sayNo();
  });

  return {
    title: pending.title || pending.tool,
    body: [
      pending.careful &&
        h('p', { class: 'ask-careful' }, icon('error'), 'Read this one closely. It may be hard to undo.'),
      pending.description && h('p', { class: 'ask-about' }, pending.description),
      pending.detail && detail,
      pending.detail && more,
    ],
    actions: [
      h('div', { class: 'ask-row' }, allow, always),
      h('div', { class: 'ask-row' }, note, deny),
    ],
    initial: pending.careful ? deny : null,
  };
}

function questionField(entry, name, several, changed) {
  const kind = entry.multiSelect ? 'checkbox' : 'radio';
  const pick = () => h('input', { type: kind, name });
  const choices = entry.options.map((option) => {
    const input = pick();
    const row = h(
      'label',
      { class: 'pick' },
      input,
      h('span', { class: 'pick-text' }, h('span', { class: 'pick-label' }, option.label), option.description && h('span', { class: 'pick-about' }, option.description)),
    );
    return { input, row, value: () => option.label };
  });

  const other = pick();
  const text = h('input', { class: 'field', type: 'text', placeholder: 'Your answer', 'aria-label': `Something else, for: ${entry.question}` });
  text.addEventListener('input', () => {
    if (text.value.trim()) other.checked = true;
    changed();
  });
  other.addEventListener('change', () => other.checked && text.focus());
  choices.push({
    input: other,
    row: h('div', { class: 'pick' }, h('label', { class: 'pick-other' }, other, h('span', { class: 'pick-label' }, 'Something else')), text),
    value: () => text.value.trim(),
  });

  const el = h(
    'fieldset',
    { class: 'question' },
    // A single question is already the heading of the whole request.
    h('legend', { class: !several && 'sr' }, several && entry.header && h('span', { class: 'question-header' }, entry.header), entry.question),
    entry.multiSelect && h('p', { class: 'question-hint' }, 'Choose any that apply.'),
    h('div', { class: 'picks' }, choices.map((choice) => choice.row)),
  );
  el.addEventListener('change', changed);
  return {
    el,
    first: choices[0].input,
    /** The chosen answers, or null while something is still missing. */
    answer() {
      const values = choices.filter((choice) => choice.input.checked).map((choice) => choice.value());
      return values.length && values.every(Boolean) ? values.join(', ') : null;
    },
  };
}

function questions(pending, answer) {
  const submit = h('button', { type: 'submit', class: 'btn primary', disabled: true }, 'Answer');
  const changed = () => (submit.disabled = fields.some((field) => field.answer() === null));
  const several = pending.questions.length > 1;
  const fields = pending.questions.map((entry, n) => questionField(entry, `${pending.id}-${n}`, several, changed));
  return {
    title: several ? `${pending.questions.length} questions for you` : pending.questions[0].question,
    body: fields.map((field) => field.el),
    actions: [h('div', { class: 'ask-row' }, submit)],
    initial: fields[0]?.first ?? null,
    changed,
    submit() {
      if (submit.disabled) return;
      answer({ answers: Object.fromEntries(pending.questions.map((entry, n) => [entry.question, fields[n].answer()])) });
    },
  };
}

/** respond(response) resolves once the answer has been taken. */
export function createRequest({ pending, respond }) {
  let shownAt = 0;
  let sending = false;
  const error = h('p', { class: 'problem', role: 'alert', hidden: true });

  async function answer(response) {
    if (sending || performance.now() - shownAt < SETTLE) return;
    sending = true;
    error.hidden = true;
    controls.disabled = true;
    try {
      await respond(response);
    } catch (reason) {
      sending = false;
      controls.disabled = false;
      error.textContent = `Your answer did not go through: ${explain(reason, 'try again.')}`;
      error.hidden = false;
      parts.changed?.();
    }
  }

  const kind = pending.kind === 'question' ? questions : pending.next ? createPlan : permission;
  const parts = kind(pending, answer);
  const waiting = h('span', { class: 'ask-waiting', hidden: true });
  const heading = h('h3', { class: 'ask-title', id: `ask-${pending.id}` }, icon('needs'), h('span', null, parts.title), waiting);
  // One switch turns every control in it off while an answer is on its way.
  const controls = h(
    'fieldset',
    { class: 'ask-controls' },
    h('div', { class: 'ask-body' }, parts.body),
    error,
    h('div', { class: 'ask-actions' }, parts.actions),
  );
  const el = h('form', { class: 'ask', tabindex: -1, 'aria-labelledby': heading.id }, heading, controls);
  if (pending.careful) el.classList.add('careful');
  if (parts.look) el.classList.add(parts.look);

  el.addEventListener('submit', (event) => {
    event.preventDefault();
    parts.submit?.();
  });
  // The second half of a double click must not leave the keyboard on a button of the next request.
  el.addEventListener('mousedown', (event) => {
    if (performance.now() - shownAt < SETTLE) event.preventDefault();
  });
  // A held key must never run from one request into the next.
  el.addEventListener('keydown', (event) => {
    if (event.repeat && (event.key === 'Enter' || event.key === ' ') && !event.target.matches('input[type="text"]')) event.preventDefault();
  });

  return {
    el,
    careful: Boolean(pending.careful),
    /** Call each time it is put on the page. */
    shown() {
      shownAt = performance.now();
    },
    setCount(count) {
      waiting.hidden = count < 2;
      setText(waiting, `${count - 1} more waiting`);
    },
    focus() {
      (parts.initial ?? el).focus({ preventScroll: true });
    },
  };
}
