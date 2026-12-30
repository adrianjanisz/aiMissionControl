// Names of files in the conversation that open with a click. Only the main process knows which ones are really there, so
// it is asked once for all the names that came onto the page together, and looks again before it opens anything.
import { MOST_NAMES, readName } from '../file-names.js';

const known = new WeakMap(); // element -> { id, name, path, folder, line }

/** The file behind a name on the page, or null: { path, folder, line }, and the chat's id and the name to ask for it with. */
export const fileOf = (el) => known.get(el) ?? null;

/** What the tip says about it, in three parts. The one in the middle stands out. */
export function placeWords({ path, line }) {
  const cut = path.replace(/\\$/, '').lastIndexOf('\\') + 1;
  return [path.slice(0, cut), path.slice(cut), line ? `, line ${line}` : ''];
}

const namedBy = (event) => event.target.closest?.('.file-link');

/** owner() is the id of the chat on the page. One of these goes with one conversation. */
export function createFileLinks({ bridge, owner }) {
  let answers = new WeakMap(); // item -> Map(name -> what was found), so drawing it again asks nothing
  let waiting = []; // { id, el, name, told }
  let timer = 0;

  function show(id, { el, name }, file) {
    if (!file) return;
    known.set(el, { ...file, id, name, line: readName(name).line });
    el.classList.add('file-link');
    el.setAttribute('role', 'link');
    if (!el.hasAttribute('tabindex')) el.tabIndex = 0;
    el.removeAttribute('title'); // the tip says it
  }

  async function ask() {
    timer = 0;
    const id = owner();
    const all = waiting.filter((one) => one.id === id);
    waiting = [];
    const names = [...new Set(all.map((one) => one.name))];
    for (let n = 0; n < names.length; n += MOST_NAMES) {
      const some = names.slice(n, n + MOST_NAMES);
      const found = await bridge.findFiles(id, some).catch(() => null);
      if (!found) return; // they stay plain words
      const files = new Map(some.map((name, at) => [name, found[at]]));
      for (const one of all) {
        if (!files.has(one.name)) continue;
        one.told.set(one.name, files.get(one.name));
        show(id, one, files.get(one.name));
      }
    }
  }

  return {
    /** Makes these names links when there is such a file: [{ el, name }]. They belong to an item that will not change any more. */
    find(item, names) {
      const id = owner();
      const told = answers.get(item) ?? new Map();
      answers.set(item, told);
      for (const one of names) {
        if (known.has(one.el) || !readName(one.name)) continue;
        if (told.has(one.name)) show(id, one, told.get(one.name));
        else waiting.push({ ...one, id, told });
      }
      if (waiting.length) timer ||= setTimeout(ask, 0);
    },
    /** The conversation is shown anew, so files may have come or gone. */
    forget() {
      answers = new WeakMap();
    },
  };
}

/** Clicks, Enter and right clicks on the names in `el`. attempt(what, call) runs a call and shows what went wrong. */
export function openFiles(el, { bridge, attempt }) {
  const open = (event) => {
    const file = fileOf(namedBy(event));
    if (!file || !getSelection().isCollapsed) return; // selecting text can end on a name
    attempt('Could not open it', () => bridge.openFile(file.id, file.name));
  };
  el.addEventListener('click', open);
  el.addEventListener('keydown', (event) => event.key === 'Enter' && !event.repeat && open(event));
  el.addEventListener('contextmenu', (event) => {
    const file = fileOf(namedBy(event));
    if (!file) return;
    event.preventDefault();
    const at = { x: event.clientX, y: event.clientY, selected: !getSelection().isCollapsed };
    attempt('Could not open it', () => bridge.fileMenu(file.id, file.name, at));
  });
}
