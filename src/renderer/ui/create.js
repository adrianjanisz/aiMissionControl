// The new-agent form: only settings. It opens an empty chat, and the first message is written there.
// Closing it keeps everything that was filled in.
import { USUAL_EFFORT, nearestEffort } from '../efforts.js';
import { button, explain, h, icon, setText } from './dom.js';
import { createModelPicker } from './model.js';
import { MODES } from './words.js';

const MODEL_KEY = 'mission-control.model';
const MODE_KEY = 'mission-control.mode';

function savedModel() {
  try {
    const { model, effort } = JSON.parse(localStorage.getItem(MODEL_KEY)) ?? {};
    return { model: String(model ?? ''), effort: String(effort || USUAL_EFFORT) };
  } catch {
    return { model: '', effort: USUAL_EFFORT };
  }
}

export function createForm({ bridge, models, onCreated }) {
  const name = h('input', { class: 'field', type: 'text', id: 'new-name', maxlength: 80, placeholder: 'From your first message', autocomplete: 'off' });

  const folderText = h('span', { class: 'form-folder-text' });
  const clearFolder = button({ class: 'icon-btn small', 'aria-label': 'Use a new folder instead', title: 'Use a new folder instead' }, icon('close'));
  const chooseFolder = button({ class: 'btn', 'aria-describedby': 'new-folder' }, 'Choose folder…');
  folderText.id = 'new-folder';

  const about = h('p', { class: 'form-about', 'aria-live': 'polite' });
  const modes = MODES.map((entry) => {
    const input = h('input', { type: 'radio', name: 'new-mode', value: entry.value });
    input.addEventListener('change', () => setText(about, entry.about));
    return { input, el: h('label', { class: 'segment' }, input, h('span', null, entry.label)) };
  });

  /** Starts with what was used last, except a plan: that is for one task. */
  function resetMode() {
    const last = MODES.findIndex((entry) => entry.value === localStorage.getItem(MODE_KEY));
    modes[Math.max(last, 0)].input.checked = true;
    setText(about, MODES[Math.max(last, 0)].about);
  }
  resetMode();

  let wanted = savedModel(); // what was last asked for, even while it is not on offer
  const picker = createModelPicker({
    models,
    look: 'field',
    onModel: (model) => want({ model, effort: offered().effort }),
    onEffort: (effort) => want({ model: offered().model, effort }),
  });
  picker.opener.id = 'new-model';

  /** The model and effort to start with: `wanted`, as far as it is on offer now. */
  function offered() {
    const model = models.find(wanted.model);
    if (!model) return { model: '', effort: wanted.effort };
    return { model: model.value, effort: nearestEffort(wanted.effort, model.efforts) };
  }

  function want(next) {
    wanted = next;
    wanted = offered();
    picker.set(wanted);
  }

  models.onChange(() => picker.set(offered()));
  picker.set(offered());

  const problem = h('p', { class: 'problem', id: 'new-problem', role: 'alert', hidden: true });
  const start = h('button', { type: 'submit', class: 'btn primary' }, 'Open chat');
  const close = button({ class: 'icon-btn', 'aria-label': 'Close', title: 'Close (Esc)' }, icon('close'));

  const el = h(
    'form',
    { class: 'form', role: 'dialog', 'aria-labelledby': 'new-title', hidden: true },
    h('div', { class: 'form-top' }, h('h2', { id: 'new-title' }, 'New agent'), close),
    h(
      'div',
      { class: 'form-body' },
      h(
        'div',
        { class: 'form-pair' },
        h('div', null, h('label', { class: 'form-label', for: 'new-name' }, 'Name ', h('span', { class: 'soft' }, '(optional)')), name),
        h('div', null, h('label', { class: 'form-label', for: 'new-model' }, 'Model and effort'), picker.el),
      ),
      h('p', { class: 'form-label' }, 'Folder'),
      h('div', { class: 'form-folder' }, icon('folder'), folderText, clearFolder, chooseFolder),
      h('fieldset', { class: 'form-modes' }, h('legend', { class: 'form-label' }, 'Permissions'), h('div', { class: 'segments' }, modes.map((entry) => entry.el))),
      about,
    ),
    h('div', { class: 'form-end' }, problem, start, h('span', { class: 'key' }, 'Enter')),
  );

  let cwd = null;
  let sending = false;
  let returnTo = null;

  function complain(text) {
    problem.hidden = text === '';
    problem.textContent = text;
  }

  function drawFolder() {
    setText(folderText, cwd ?? 'Make a new folder');
    folderText.classList.toggle('path', cwd !== null);
    clearFolder.hidden = cwd === null;
  }

  function reset() {
    name.value = '';
    cwd = null;
    resetMode();
    drawFolder();
    complain('');
  }

  chooseFolder.addEventListener('click', async () => {
    try {
      const picked = await bridge.pickFolder();
      if (picked) cwd = picked;
      drawFolder();
    } catch (reason) {
      complain(`Could not choose a folder: ${explain(reason, 'something went wrong.')}`);
    }
  });
  clearFolder.addEventListener('click', () => {
    cwd = null;
    drawFolder();
    chooseFolder.focus();
  });

  async function submit() {
    if (sending) return;
    sending = start.disabled = true;
    setText(start, 'Opening');
    complain('');
    const request = {
      name: name.value.trim(),
      mode: modes.find((entry) => entry.input.checked).input.value,
      ...offered(),
    };
    if (cwd) request.cwd = cwd;
    try {
      const agent = await bridge.create(request);
      localStorage.setItem(MODEL_KEY, JSON.stringify(wanted));
      if (request.mode !== 'plan') localStorage.setItem(MODE_KEY, request.mode);
      reset();
      onCreated(agent);
    } catch (reason) {
      complain(`Could not open a chat: ${explain(reason, 'something went wrong. Try again.')}`);
    } finally {
      sending = start.disabled = false;
      setText(start, 'Open chat');
    }
  }

  el.addEventListener('submit', (event) => {
    event.preventDefault();
    submit();
  });
  el.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.repeat) {
      // The same press that opened the form should not send it off as well.
      event.preventDefault();
    } else if (event.key === 'Tab') {
      const stops = [...el.querySelectorAll('button, input')].filter((stop) => !stop.disabled && stop.checkVisibility());
      const edge = event.shiftKey ? stops[0] : stops.at(-1);
      if (document.activeElement !== edge) return;
      event.preventDefault();
      (event.shiftKey ? stops.at(-1) : stops[0]).focus();
    }
  });

  drawFolder();

  const api = {
    el,
    get isOpen() {
      return !el.hidden;
    },
    open() {
      if (el.hidden) returnTo = document.activeElement;
      el.hidden = false;
      name.focus({ preventScroll: true });
    },
    close({ refocus = true } = {}) {
      if (el.hidden) return false;
      picker.close(false);
      el.hidden = true;
      const visible = returnTo?.isConnected && returnTo !== document.body && returnTo.checkVisibility();
      if (refocus && visible) returnTo.focus({ preventScroll: true });
      return true;
    },
    /** One step back: the open list of models, then the form. False when there was nothing to close. */
    back: () => picker.close() || api.close(),
  };
  close.addEventListener('click', () => api.close());
  return api;
}
