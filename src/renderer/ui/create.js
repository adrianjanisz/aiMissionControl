// The new-agent form. Closing it keeps everything that was typed.
import { button, explain, h, icon, setText } from './dom.js';
import { createDictation } from './dictation.js';
import { createModelPicker } from './model.js';
import { MODES, nameFromPrompt } from './words.js';

const MODEL_KEY = 'event-horizon.model';

function savedModel() {
  try {
    const { model, effort } = JSON.parse(localStorage.getItem(MODEL_KEY)) ?? {};
    return { model: String(model ?? ''), effort: String(effort ?? '') };
  } catch {
    return { model: '', effort: '' };
  }
}

export function createForm({ bridge, models, blocked, onCreated }) {
  const prompt = h('textarea', { class: 'field form-prompt', rows: 4, id: 'new-prompt', 'aria-describedby': 'new-problem' });
  const dictation = createDictation({ bridge, input: prompt });
  const name = h('input', { class: 'field', type: 'text', id: 'new-name', maxlength: 80, placeholder: 'Taken from the prompt', autocomplete: 'off' });

  const folderText = h('span', { class: 'form-folder-text' });
  const clearFolder = button({ class: 'icon-btn small', 'aria-label': 'Use a new folder instead', title: 'Use a new folder instead' }, icon('close'));
  const chooseFolder = button({ class: 'btn', 'aria-describedby': 'new-folder' }, 'Choose folder…');
  folderText.id = 'new-folder';

  const about = h('p', { class: 'form-about', 'aria-live': 'polite' });
  const modes = MODES.map((entry, n) => {
    const input = h('input', { type: 'radio', name: 'new-mode', value: entry.value, checked: n === 0 });
    input.addEventListener('change', () => setText(about, entry.about));
    return { input, el: h('label', { class: 'segment' }, input, h('span', null, entry.label)) };
  });
  setText(about, MODES[0].about);

  let wanted = savedModel(); // what was last asked for, even while it is not on offer
  const picker = createModelPicker({
    models,
    look: 'field',
    onModel: (model) => want({ model, effort: offered().effort }),
    onEffort: (effort) => want({ model: offered().model, effort }),
  });
  picker.opener.id = 'new-model';

  /** The model and effort to launch with: `wanted`, as far as it is on offer now. */
  function offered() {
    const model = models.find(wanted.model);
    if (!model) return { model: '', effort: '' };
    return { model: model.value, effort: model.efforts.includes(wanted.effort) ? wanted.effort : '' };
  }

  function want(next) {
    wanted = next;
    wanted = offered();
    picker.set(wanted);
  }

  models.onChange(() => picker.set(offered()));
  picker.set(offered());

  const problem = h('p', { class: 'problem', id: 'new-problem', role: 'alert', hidden: true });
  const launch = h('button', { type: 'submit', class: 'btn primary' }, 'Launch');
  const close = button({ class: 'icon-btn', 'aria-label': 'Close', title: 'Close (Esc)' }, icon('close'));

  const el = h(
    'form',
    { class: 'form', role: 'dialog', 'aria-labelledby': 'new-title', hidden: true },
    h('div', { class: 'form-top' }, h('h2', { id: 'new-title' }, 'New agent'), close),
    h(
      'div',
      { class: 'form-body' },
      h('div', { class: 'dictation-row' }, h('label', { class: 'form-label', for: 'new-prompt' }, 'What should it work on?'), dictation.el),
      prompt,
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
    h('div', { class: 'form-end' }, problem, launch, h('span', { class: 'key' }, 'Ctrl Enter')),
  );

  let ownName = false; // the user typed a name, so stop suggesting one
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
    prompt.value = '';
    name.value = '';
    ownName = false;
    cwd = null;
    modes[0].input.checked = true;
    setText(about, MODES[0].about);
    drawFolder();
    complain('');
  }

  prompt.addEventListener('input', () => {
    complain('');
    if (!ownName) name.value = nameFromPrompt(prompt.value);
  });
  name.addEventListener('input', () => (ownName = name.value.trim() !== ''));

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
    if (dictation.active) return void dictation.stop(); // finish writing first, never launch without the words
    const text = prompt.value.trim();
    if (!text) {
      complain('Write what it should work on first.');
      prompt.focus();
      return;
    }
    if (blocked()) return;
    sending = launch.disabled = true;
    setText(launch, 'Launching');
    complain('');
    const request = {
      name: name.value.trim() || nameFromPrompt(text) || 'New agent',
      prompt: text,
      mode: modes.find((entry) => entry.input.checked).input.value,
      ...offered(),
    };
    if (cwd) request.cwd = cwd;
    try {
      const agent = await bridge.create(request);
      localStorage.setItem(MODEL_KEY, JSON.stringify(wanted));
      reset();
      onCreated(agent);
    } catch (reason) {
      complain(`Could not launch it: ${explain(reason, 'something went wrong. Try again.')}`);
    } finally {
      sending = launch.disabled = false;
      setText(launch, 'Launch');
    }
  }

  el.addEventListener('submit', (event) => {
    event.preventDefault();
    submit();
  });
  el.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.ctrlKey && !event.isComposing) {
      event.preventDefault();
      if (!event.repeat) submit();
    } else if (event.key === 'Enter' && event.target === name) {
      // Enter in the name field should not launch anything by surprise.
      event.preventDefault();
    } else if (event.key === 'Tab') {
      const stops = [...el.querySelectorAll('button, input, textarea')].filter((stop) => !stop.disabled && stop.checkVisibility());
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
      prompt.focus({ preventScroll: true });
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
