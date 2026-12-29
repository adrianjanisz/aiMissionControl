// The "/" menu over the message box: Claude's commands and skills, found by typing. The keyboard stays in the box.
import { button, h, icon, setText } from './dom.js';

const CEILING = 48; // below the title bar
const GAP = 6; // to the message box
const TALL = 348;
const PAGE = 6; // rows that Page Up and Page Down skip

/** The commands that fit what was typed after the "/", the best one first. Ties keep the order they came in. */
export function findCommands(list, typed) {
  const text = typed.toLowerCase();
  if (!text) return list;
  const score = ({ name, description, aliases = [] }) => {
    const names = [name, ...aliases].map((word) => word.toLowerCase());
    if (names.includes(text)) return 0;
    if (names[0].startsWith(text)) return 1;
    if (names.some((word) => word.startsWith(text))) return 2;
    if (names[0].split(/[-_:.]/).some((part) => part.startsWith(text))) return 3;
    if (names[0].includes(text)) return 4;
    const words = description.toLowerCase();
    if (words.split(/[^\p{L}\p{N}]+/u).some((word) => word.startsWith(text))) return 5;
    return words.includes(text) ? 6 : Infinity;
  };
  return list
    .map((command) => ({ command, rank: score(command) }))
    .filter(({ rank }) => rank < Infinity)
    .sort((a, b) => a.rank - b.rank)
    .map(({ command }) => command);
}

const isWhole = ({ name, aliases = [] }, typed) => [name, ...aliases].some((word) => word.toLowerCase() === typed.toLowerCase());

export function createCommands({ bridge, input, owner }) {
  const list = h('ul', { class: 'commands-list', id: 'commands-list', role: 'listbox', 'aria-label': 'Commands' });
  const note = h('p', { class: 'commands-note' });
  const count = h('div', { class: 'sr', role: 'status' });
  const opener = button({ class: 'icon-btn commands-open', 'aria-label': 'Commands', title: 'Commands (type /)', 'aria-expanded': 'false' }, icon('slash'));
  const menu = h('div', { class: 'commands', hidden: true }, list, note);
  const el = h('div', { class: 'commands-place' }, menu, count);

  let known = []; // from the last chat that was asked about, so there is something to show at once
  let state = 'asking'; // asking | known | failed
  let found = [];
  let active = 0;
  let open = false;
  let dismissed = false; // closed with Esc, so it stays away for the rest of this message's "/"

  /** What stands after a "/" at the start, or null when that is not what is being written. */
  function typed() {
    const [all, word] = /^\/(\S*)/.exec(input.value) ?? [];
    const at = input.selectionStart;
    return all !== undefined && at === input.selectionEnd && at > 0 && at <= all.length ? word : null;
  }

  async function ask() {
    const id = owner();
    state = 'asking';
    try {
      const next = await bridge.commands(id);
      if (id !== owner()) return;
      known = next;
      state = 'known';
    } catch {
      if (id !== owner()) return;
      state = 'failed';
    }
    if (open) draw();
  }

  // --- Drawing ---
  function row(command, n) {
    const el = h(
      'li',
      { class: 'command', role: 'option', id: `command-${n}` },
      h('span', { class: 'command-name' }, `/${command.name}`),
      command.hint && h('span', { class: 'command-hint' }, command.hint),
      command.description && h('span', { class: 'command-about' }, command.description),
    );
    el.addEventListener('pointermove', () => n !== active && mark(n, false));
    el.addEventListener('click', () => pick(command));
    return el;
  }

  function draw() {
    const before = found[active]?.name;
    found = findCommands(known, typed() ?? '');
    list.replaceChildren(...found.map(row));
    list.hidden = found.length === 0;
    const words = { asking: 'Looking up the commands…', failed: 'The commands could not be loaded. You can still type one.', known: '' }[state];
    setText(note, found.length ? '' : words);
    note.hidden = !note.textContent;
    menu.hidden = list.hidden && note.hidden;
    if (menu.hidden) {
      setText(count, 'No commands');
      return tellInput();
    }
    setText(count, found.length === 1 ? '1 command' : `${found.length} commands`);
    menu.style.maxHeight = `${Math.max(0, Math.min(TALL, el.getBoundingClientRect().top - GAP - CEILING))}px`;
    mark(Math.max(0, found.findIndex((command) => command.name === before)));
  }

  function mark(n, scroll = true) {
    list.children[active]?.setAttribute('aria-selected', 'false');
    active = n;
    const chosen = list.children[active];
    chosen?.setAttribute('aria-selected', 'true');
    if (scroll) chosen?.scrollIntoView({ block: 'nearest' });
    tellInput();
  }

  /** The box is only a combobox while there is a list to go with it. */
  function tellInput() {
    const shown = open && !menu.hidden;
    const now = {
      role: shown && 'combobox',
      'aria-expanded': shown && 'true',
      'aria-autocomplete': shown && 'list',
      'aria-controls': shown && list.id,
      'aria-activedescendant': shown && found.length > 0 && `command-${active}`,
    };
    for (const [name, value] of Object.entries(now)) {
      if (value) input.setAttribute(name, value);
      else input.removeAttribute(name);
    }
    opener.setAttribute('aria-expanded', String(shown));
  }

  // --- Opening and closing ---
  function show() {
    if (!open) {
      open = true;
      found = [];
      ask();
    }
    found = []; // what was typed has changed, so the best match is the first again
    draw();
  }

  function close() {
    if (!open) return;
    open = false;
    menu.hidden = true;
    setText(count, '');
    tellInput();
  }

  function pick(command) {
    const [head] = /^\/\S*\s*/.exec(input.value) ?? [''];
    input.focus({ preventScroll: true });
    input.setSelectionRange(0, head.length);
    document.execCommand('insertText', false, `/${command.name} `); // so Ctrl+Z takes it back
    close();
  }

  opener.addEventListener('mousedown', (event) => event.preventDefault());
  opener.addEventListener('click', () => {
    const wasOpen = open && !menu.hidden;
    input.focus({ preventScroll: true });
    if (wasOpen) {
      if (input.value.trim() === '/') {
        input.select();
        document.execCommand('delete');
      }
      return close();
    }
    dismissed = false;
    const [head] = /^\/\S*/.exec(input.value) ?? [];
    if (head) {
      input.setSelectionRange(head.length, head.length);
      return show();
    }
    // What is already there becomes what the command is about.
    const rest = input.value !== '';
    input.setSelectionRange(0, 0);
    document.execCommand('insertText', false, rest ? '/ ' : '/');
    input.setSelectionRange(1, 1);
    show();
  });

  input.addEventListener('beforeinput', () => {
    if (input.value === '') dismissed = false; // a new message
  });
  input.addEventListener('input', () => {
    if (typed() === null) {
      dismissed = false;
      close();
    } else if (!dismissed) show();
  });
  input.addEventListener('blur', close);
  // The caret can leave the command without anything being typed.
  document.addEventListener('selectionchange', () => open && typed() === null && close());
  menu.addEventListener('mousedown', (event) => event.preventDefault());
  window.addEventListener('resize', () => open && draw());

  input.addEventListener('keydown', (event) => {
    if (!open || menu.hidden || event.isComposing || event.keyCode === 229 || event.ctrlKey || event.altKey || event.metaKey) return;
    const last = found.length - 1;
    if (event.key === 'Escape') {
      dismissed = true;
      close();
    } else if (last < 0) return;
    else if (event.key === 'ArrowDown') mark(active === last ? 0 : active + 1);
    else if (event.key === 'ArrowUp') mark(active === 0 ? last : active - 1);
    else if (event.key === 'PageDown') mark(Math.min(last, active + PAGE));
    else if (event.key === 'PageUp') mark(Math.max(0, active - PAGE));
    else if (event.shiftKey) return;
    else if (event.key === 'Tab') pick(found[active]);
    else if (event.key === 'Enter') {
      if (isWhole(found[active], typed() ?? '')) return close(); // the message box sends it
      pick(found[active]);
    } else return;
    event.preventDefault();
    event.stopImmediatePropagation();
  });

  return {
    el,
    opener,
    /** Another chat comes into view. */
    leave() {
      dismissed = false;
      close();
    },
  };
}
