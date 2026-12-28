// Which Claude model an agent runs on and how hard it thinks: the list on offer, and the button that opens it.
import { button, h, icon, setText } from './dom.js';
import { effortWord, modelWord } from './words.js';

const ONLY_DEFAULT = [{ value: '', name: 'Default', description: '', efforts: [], older: false }];

/** The models on offer, shared by the panel and the form. Keeps the last list that worked. */
export function createModels({ store, bridge }) {
  const listeners = new Set();
  let list = ONLY_DEFAULT;
  let failed = false;
  let latest = 0;
  let account = store.auth.state;

  async function load() {
    const turn = ++latest;
    let next = null;
    try {
      next = await bridge.models();
    } catch {
      // Said in the popover, where it matters.
    }
    if (turn !== latest) return;
    failed = !next;
    if (next?.length) list = next;
    for (const fn of listeners) fn();
  }

  bridge.onEvent((event) => event.type === 'models' && load());
  store.subscribe((change) => {
    if (change.type !== 'auth' || store.auth.state === account) return;
    account = store.auth.state;
    if (account === 'in' || account === 'out') load();
    else for (const fn of listeners) fn();
  });
  load();

  return {
    get list() {
      return list;
    },
    /** What to say about a list that holds only the default, or ''. */
    get gap() {
      if (failed) return 'The list of models could not be loaded. Close and open this to try again.';
      return list.length === 1 && (account === 'out' || account === 'signing-in') ? 'Sign in to choose a model.' : '';
    },
    find: (value) => list.find((model) => model.value === value),
    retry: () => failed && load(),
    onChange: (fn) => listeners.add(fn),
  };
}

const EDGE = 8; // to the edge of the window
const CEILING = 48; // below the title bar, which Windows uses for dragging
const GAP = 6; // to the button
const SNUG = 320; // less height than this is too little to choose from

let serial = 0;

/** A button that reads "Opus 5.6 · High" and the popover behind it. It shows what set() says, not what was last clicked. */
export function createModelPicker({ models, look, onModel, onEffort }) {
  const noteId = `model-note-${++serial}`;
  const name = h('span', { class: 'model-name' });
  const level = h('span', { class: 'model-level' });
  const words = h('span', { class: 'model-words' }, name, level);
  const opener = button({ class: `model-open ${look}`, 'aria-haspopup': 'menu', 'aria-expanded': 'false', title: 'Model and effort' }, words);

  const current = h('div', { role: 'group', 'aria-label': 'Model' });
  const older = h('div', { role: 'group', 'aria-label': 'Older models', hidden: true });
  const more = button({ class: 'model-older', role: 'menuitem', tabindex: -1, 'aria-expanded': 'false' }, icon('chevron'), 'Older models');
  const list = h('div', { class: 'model-list' }, current, more, older);
  const levels = h('div', { class: 'segments', role: 'group', 'aria-label': 'Effort' });
  const none = h('p', { class: 'soft' });
  const effort = h('div', { class: 'model-effort' }, h('p', { class: 'model-label' }, 'Effort'), levels, none);
  const note = h('p', { class: 'model-note', id: noteId });
  const popover = h(
    'div',
    { class: 'model-pop', popover: 'manual', role: 'menu', 'aria-label': 'Model and effort', 'aria-describedby': noteId },
    list,
    effort,
    note,
  );

  let pick = { model: '', effort: '', busy: false };
  let side = null; // where the popover went when it opened, so it does not jump about while open
  let drawnModels = '';
  let drawnLevels = '';

  const isOpen = () => popover.matches(':popover-open');

  function choose(what, value, tell) {
    close();
    if (value !== pick[what]) tell(value);
  }

  // --- Drawing ---
  function drawModels(found) {
    // Before the list has arrived, a missing model says nothing about whether it is still offered.
    const gone = { value: pick.model, name: pick.model, description: models.list.length > 1 ? 'No longer offered' : '', older: false };
    const all = found ? models.list : [...models.list, gone];
    const key = JSON.stringify(all);
    if (key !== drawnModels) {
      drawnModels = key;
      const held = list.contains(document.activeElement);
      const row = (model) =>
        button(
          { class: 'model-item', role: 'menuitemradio', tabindex: -1, 'data-value': model.value, onclick: () => choose('model', model.value, onModel) },
          h('span', { class: 'model-item-name' }, model.name),
          model.description && h('span', { class: 'model-item-about' }, model.description),
          icon('tick'),
        );
      current.replaceChildren(...all.filter((model) => !model.older).map(row));
      older.replaceChildren(...all.filter((model) => model.older).map(row));
      more.hidden = !older.childElementCount;
      if (more.hidden) older.hidden = true;
      if (held && !list.contains(document.activeElement)) focusChosen();
    }
    for (const item of list.querySelectorAll('.model-item')) item.setAttribute('aria-checked', String(item.dataset.value === pick.model));
  }

  function drawLevels(found) {
    const offered = found?.efforts ?? [];
    const key = offered.join();
    if (key !== drawnLevels) {
      drawnLevels = key;
      const held = levels.contains(document.activeElement);
      levels.replaceChildren(
        ...(offered.length ? ['', ...offered] : []).map((value) =>
          button({ class: 'segment', role: 'menuitemradio', tabindex: -1, 'data-value': value, onclick: () => choose('effort', value, onEffort) }, effortWord(value)),
        ),
      );
      if (held && !levels.contains(document.activeElement)) focusChosen();
    }
    for (const item of levels.children) item.setAttribute('aria-checked', String(item.dataset.value === pick.effort));
    levels.hidden = !offered.length;
    none.hidden = !levels.hidden;
    setText(none, found ? `${modelWord(found, models.list)} has no effort setting.` : '');
    effort.hidden = !offered.length && (!found || models.list.length === 1);
  }

  function draw() {
    const found = models.find(pick.model);
    const model = found ? modelWord(found, models.list) : pick.model;
    const word = pick.effort ? effortWord(pick.effort) : found?.efforts.length ? 'Default effort' : '';
    setText(name, model);
    setText(level, word && `· ${word}`);
    words.classList.toggle('plain', !pick.effort);
    opener.setAttribute('aria-label', `Model and effort: ${[found?.name ?? pick.model, word].filter(Boolean).join(', ')}`);
    drawModels(found);
    drawLevels(found);
    setText(note, pick.busy ? 'Changes apply from the next reply.' : models.gap);
    note.hidden = !note.textContent;
    if (isOpen()) place();
  }

  // --- Opening and closing ---
  function place() {
    const at = opener.getBoundingClientRect();
    const scrolled = list.scrollTop;
    popover.style.maxHeight = 'none';
    const width = popover.offsetWidth;
    const height = popover.offsetHeight;
    const floor = window.innerHeight - EDGE;
    const room = { below: floor - at.bottom - GAP, above: at.top - GAP - CEILING, beside: floor - CEILING };
    if (!side) {
      side = room.below > room.above ? 'below' : 'above';
      if (height <= room.below) side = 'below';
      else if (height <= room.above) side = 'above';
      else if (room[side] < SNUG && at.left - GAP - width >= EDGE) side = 'beside';
    }
    const tall = Math.min(height, room[side]);
    const middle = at.top + (at.height - tall) / 2;
    const top = { below: at.bottom + GAP, above: at.top - GAP - tall, beside: Math.max(CEILING, Math.min(middle, floor - tall)) }[side];
    const left = side === 'beside' ? at.left - GAP - width : at.right - width;
    popover.style.maxHeight = `${Math.floor(room[side])}px`;
    popover.style.top = `${Math.round(top)}px`;
    popover.style.left = `${Math.round(Math.max(EDGE, Math.min(left, window.innerWidth - width - EDGE)))}px`;
    list.scrollTop = scrolled;
  }

  function focusOn(item) {
    item.focus({ preventScroll: true });
    if (list.contains(item)) item.scrollIntoView({ block: 'nearest' });
  }

  function focusChosen() {
    const items = [...list.querySelectorAll('.model-item')].filter((item) => item.checkVisibility());
    const chosen = items.find((item) => item.dataset.value === pick.model) ?? items[0];
    if (chosen) focusOn(chosen);
  }

  function showOlder(open) {
    older.hidden = !open;
    more.setAttribute('aria-expanded', String(open));
  }

  function open() {
    models.retry();
    side = null;
    showOlder([...older.children].some((item) => item.dataset.value === pick.model));
    popover.showPopover();
    opener.setAttribute('aria-expanded', 'true');
    place();
    focusChosen();
  }

  function close(refocus = true) {
    if (!isOpen()) return false;
    popover.hidePopover();
    opener.setAttribute('aria-expanded', 'false');
    if (refocus) opener.focus({ preventScroll: true });
    return true;
  }

  opener.addEventListener('click', () => (isOpen() ? close() : open()));
  opener.addEventListener('keydown', (event) => {
    if (isOpen() || event.ctrlKey || !['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    open();
  });
  more.addEventListener('click', () => {
    showOlder(older.hidden);
    place();
    if (!older.hidden) older.scrollIntoView({ block: 'nearest' });
  });

  popover.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.key === 'Tab') {
      // Back on the button first, so Tab goes on from there.
      close();
      return;
    }
    const active = document.activeElement;
    const inLevels = levels.contains(active);
    const steps = inLevels ? [...levels.children] : [...list.querySelectorAll('button')].filter((item) => item.checkVisibility());
    const at = steps.indexOf(active);
    const by = { ArrowDown: 1, ArrowUp: -1, ArrowRight: 1, ArrowLeft: -1 }[event.key];
    const sideways = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
    let next;
    if (event.key === 'Home') next = steps[0];
    else if (event.key === 'End') next = steps.at(-1);
    else if (!by || (sideways && !inLevels)) return;
    else if (sideways) next = steps[(at + by + steps.length) % steps.length];
    else {
      // Up and down treat the effort levels as one more row under the models.
      const rows = [...list.querySelectorAll('button')].filter((item) => item.checkVisibility());
      if (!levels.hidden) rows.push([...levels.children].find((item) => item.getAttribute('aria-checked') === 'true') ?? levels.firstElementChild);
      const row = inLevels ? rows.length - 1 : rows.indexOf(active);
      next = rows[(row + by + rows.length) % rows.length];
    }
    event.preventDefault();
    focusOn(next);
  });
  popover.addEventListener('focusout', (event) => {
    const to = event.relatedTarget;
    if (to && to !== opener && !popover.contains(to)) close(false);
  });
  document.addEventListener('pointerdown', (event) => {
    if (!popover.contains(event.target) && !opener.contains(event.target)) close(false);
  });
  window.addEventListener('resize', () => {
    side = null;
    if (isOpen()) place();
  });

  models.onChange(draw);
  draw();

  return {
    el: h('div', { class: 'model' }, opener, popover),
    opener,
    set(next) {
      if (Object.keys(next).every((key) => next[key] === pick[key])) return;
      pick = { ...pick, ...next };
      draw();
    },
    close,
  };
}
