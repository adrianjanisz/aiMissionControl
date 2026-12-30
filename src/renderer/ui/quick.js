// Ctrl+K: a small box that finds a chat by a few letters of its name or folder and goes there. The keyboard stays in the field.
import { explain, h, icon, setIcon, setText } from './dom.js';
import { rankChats } from './quick-rank.js';
import { baseName, statusWord, usedWord } from './words.js';

const PAGE = 6; // rows that Page Up and Page Down skip

/**
 * onBring(id): puts a hidden chat back on the map, and resolves once it is there
 * onPick(id):  goes to a chat
 */
export function createQuick({ store, bridge, onBring, onPick }) {
  const list = h('ul', { class: 'quick-list', id: 'quick-list', role: 'listbox', 'aria-label': 'Chats' });
  const input = h('input', {
    class: 'quick-field', type: 'text', role: 'combobox', placeholder: 'Find a chat', spellcheck: 'false', autocomplete: 'off',
    'aria-label': 'Find a chat by its name or folder', 'aria-autocomplete': 'list', 'aria-expanded': 'true', 'aria-controls': list.id,
  });
  const note = h('p', { class: 'quick-note', hidden: true });
  const problem = h('p', { class: 'problem', role: 'alert', hidden: true });
  const count = h('div', { class: 'sr', role: 'status' });
  const box = h('div', { class: 'quick-box', role: 'dialog', 'aria-label': 'Find a chat' }, h('div', { class: 'quick-top' }, icon('search'), input), list, note, problem, count);
  const el = h('div', { class: 'quick', hidden: true }, box);

  const rows = new Map(); // chat id -> its row, as long as the box is open
  const used = new Map(); // chat id -> when it was last used, as it was when the box opened, so the rows stay where they are
  let off = []; // the hidden chats
  let found = [];
  let chosen = null; // a chat id
  let bringing = false;
  let returnTo = null;
  let serial = 0;

  function chats() {
    const all = [...store.agents.values(), ...off.filter(({ id }) => !store.agents.has(id)).map((chat) => ({ ...chat, hidden: true }))];
    return all.map((chat) => {
      if (!used.has(chat.id)) used.set(chat.id, chat.usedAt);
      return { ...chat, usedAt: used.get(chat.id) };
    });
  }

  // --- Rows ---
  function createRow(id) {
    const mark = h('span', { class: 'quick-mark' });
    const name = h('span', { class: 'quick-name' });
    const folder = h('span', { class: 'quick-folder' });
    const word = h('span', { class: 'quick-word' });
    const row = h('li', { class: 'quick-row', role: 'option', id: `quick-${++serial}`, 'aria-selected': 'false' }, mark, h('span', { class: 'quick-about' }, name, folder), word);
    row.addEventListener('pointermove', () => chosen !== id && choose(id, false));
    row.addEventListener('click', () => pick(id));
    return { el: row, mark, name, folder, word };
  }

  function drawRow(chat) {
    if (!rows.has(chat.id)) rows.set(chat.id, createRow(chat.id));
    const row = rows.get(chat.id);
    const status = chat.hidden ? 'idle' : chat.status;
    const place = baseName(chat.cwd);
    row.el.dataset.status = status;
    row.el.classList.toggle('is-hidden', chat.hidden === true);
    row.el.title = chat.cwd;
    setIcon(row.mark, status);
    setText(row.name, chat.name);
    setText(row.folder, place === chat.name ? '' : place);
    setText(row.word, chat.hidden ? 'Hidden' : status === 'idle' ? usedWord(store.agents.get(chat.id).usedAt, Date.now()) : statusWord(chat));
    return row.el;
  }

  /** first: what was typed is new, so the best one is chosen again. */
  function draw(first) {
    found = rankChats(chats(), input.value);
    list.replaceChildren(...found.map(drawRow));
    list.hidden = found.length === 0;
    note.hidden = found.length > 0;
    setText(note, input.value.trim() ? 'No chat fits that.' : 'No chats yet.');
    setText(count, found.length === 0 ? note.textContent : found.length === 1 ? '1 chat' : `${found.length} chats`);
    input.setAttribute('aria-expanded', String(found.length > 0));
    if (!first && found.some(({ id }) => id === chosen)) return choose(chosen, false);
    // You are in the open one already, so without a word Enter goes to the one before it.
    const other = input.value.trim() ? undefined : found.find(({ id }) => id !== store.selected);
    choose((other ?? found[0])?.id ?? null);
    if (first) list.scrollTop = 0;
  }

  function choose(id, scroll = true) {
    rows.get(chosen)?.el.setAttribute('aria-selected', 'false');
    chosen = id;
    const row = rows.get(id)?.el;
    if (!row) return input.removeAttribute('aria-activedescendant');
    row.setAttribute('aria-selected', 'true');
    input.setAttribute('aria-activedescendant', row.id);
    if (scroll) row.scrollIntoView({ block: 'nearest' });
  }

  // --- Going there ---
  function complain(text) {
    setText(problem, text);
    problem.hidden = text === '';
  }

  async function pick(id) {
    if (bringing || id === null) return;
    if (!store.agents.has(id)) {
      complain('');
      bringing = true;
      try {
        await onBring(id);
      } catch (reason) {
        return complain(`Could not show it: ${explain(reason, 'something went wrong. Try again.')}`);
      } finally {
        bringing = false;
      }
      if (el.hidden) return; // closed in the meantime
    }
    close();
    onPick(id);
  }

  async function askHidden() {
    const chats = await bridge.hidden().catch(() => off);
    if (el.hidden) return;
    off = chats;
    draw(false);
  }

  function open() {
    // Something else has to be finished first.
    if ([...document.querySelectorAll('[role="dialog"], dialog')].some((other) => other.checkVisibility())) return;
    returnTo = document.activeElement;
    el.hidden = false;
    input.value = '';
    complain('');
    draw(true);
    input.focus({ preventScroll: true });
    askHidden();
  }

  function close({ refocus = true } = {}) {
    if (el.hidden) return false;
    const hadFocus = el.contains(document.activeElement) || document.activeElement === document.body;
    el.hidden = true;
    list.replaceChildren();
    rows.clear();
    used.clear();
    found = [];
    choose(null);
    setText(count, '');
    const visible = returnTo?.isConnected && returnTo !== document.body && returnTo.checkVisibility();
    if (refocus && hadFocus && visible) returnTo.focus({ preventScroll: true });
    else input.blur();
    returnTo = null;
    return true;
  }

  input.addEventListener('input', () => {
    complain('');
    draw(true);
  });
  input.addEventListener('keydown', (event) => {
    if (event.isComposing || event.keyCode === 229 || event.ctrlKey || event.altKey || event.metaKey) return;
    const at = found.findIndex(({ id }) => id === chosen);
    const last = found.length - 1;
    const to = {
      ArrowDown: at === last ? 0 : at + 1,
      ArrowUp: at <= 0 ? last : at - 1,
      PageDown: Math.min(last, at + PAGE),
      PageUp: Math.max(0, at - PAGE),
    }[event.key];
    if (to !== undefined) choose(found[to]?.id ?? null);
    else if (event.key === 'Enter') event.repeat || pick(chosen);
    else if (event.key !== 'Tab') return; // there is nothing else to go to in here
    event.preventDefault();
  });
  // Only the field takes the focus, and a press beside the box closes it.
  el.addEventListener('mousedown', (event) => {
    if (event.target !== input) event.preventDefault();
    if (event.target === el) close();
  });

  store.subscribe((change) => {
    if (el.hidden) return;
    if (change.type === 'select' && change.id !== null) close({ refocus: false });
    else if (change.type === 'agent' || change.type === 'removed') draw(false);
  });
  bridge.onEvent((event) => event.type === 'hidden' && !el.hidden && askHidden());

  return {
    el,
    get isOpen() {
      return !el.hidden;
    },
    toggle: () => close() || open(),
    close,
  };
}
