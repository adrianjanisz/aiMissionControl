// Pictures and other files for the next message: pasted, dropped or chosen, and shown above the text until they are sent.
import { MOST_FILES } from '../file-kinds.js';
import { KINDS, measure, MOST } from '../picture-kinds.js';
import { button, explain, h, icon } from './dom.js';
import { createFileTile } from './files.js';
import { fitPicture } from './fit-picture.js';
import { addressOf, createThumb } from './pictures.js';

const FROM_CLIPBOARD = /^image\.png$/; // what a pasted screenshot is always called
const START = 1_000_000; // bytes. The size of a picture is somewhere in there
const LIMITS = { pictures: MOST, files: MOST_FILES };

const isPicture = (file) => Object.values(KINDS).includes(file.type);

/** Without a good name a picture has no type, and then only what is in it tells. A folder has none either. */
async function turnsOutPicture(file) {
  if (file.type !== '' && !file.type.startsWith('image/')) return false;
  const start = await file.slice(0, START).arrayBuffer().catch(() => new ArrayBuffer(0));
  return measure(new Uint8Array(start)) !== null;
}

/** Word and Excel put a picture of the text next to it. Then the text is what is meant. */
const filesOn = (clipboard) => (clipboard.getData('text/plain').trim() ? [] : [...clipboard.files]);

/**
 * drafts    see drafts.js. The pictures and files of a message are kept there, next to its text
 * onChange  called whenever there are more or fewer
 */
export function createAttachments({ bridge, drafts, viewer, onChange }) {
  const el = h('div', { class: 'attached', role: 'group', 'aria-label': 'Files for this message', hidden: true });
  const problem = h('p', { class: 'problem attach-problem', role: 'alert', hidden: true });
  const choose = h('input', { type: 'file', multiple: true, hidden: true, tabindex: -1 });
  const said = h('span', { class: 'sr', role: 'status' });
  const add = button({ class: 'icon-btn attach', 'aria-label': 'Add files', title: 'Add files. You can also paste or drop them' }, icon('clip'));

  const coming = new Map(); // agent id -> [{ kind, name, url }], being made ready. kind is 'pictures' or 'files', and only a picture has a url
  const queues = new Map(); // agent id -> the promise of the last one, so they stay in order
  const problems = new Map(); // agent id -> text
  let tiles = new Map(); // picture or file, or what is coming -> its tile on the page
  let id = null;

  const comingTo = (agentId) => coming.get(agentId) ?? [];

  /** What stands above the box, also what is still being made ready. */
  const shownOf = (kind) => [...drafts.get(id)[kind], ...comingTo(id).filter((entry) => entry.kind === kind)];
  const shown = () => [...shownOf('pictures'), ...shownOf('files')];
  const sourceOf = (one) => (comingTo(id).includes(one) ? one.url : addressOf(id, one));

  function open(one) {
    const all = shownOf('pictures');
    viewer.open(all.map((other) => ({ src: sourceOf(other), name: other.name || 'Picture' })), all.indexOf(one));
  }

  function tile(one) {
    const isFile = shownOf('files').includes(one);
    const words = one.name || 'picture';
    const busy = comingTo(id).includes(one);
    const remove = button({ class: 'attached-remove', 'aria-label': `Remove ${words}`, title: 'Remove', onclick: () => takeBack(one) }, icon('close'));
    remove.addEventListener('mousedown', (event) => event.preventDefault());
    const { el: face } = isFile ? createFileTile(one) : { el: createThumb({ src: sourceOf(one), name: one.name || 'Picture', label: `Open ${words}`, onOpen: () => open(one) }) };
    return h('div', { class: busy ? 'attached-one busy' : 'attached-one', 'aria-busy': busy ? 'true' : null }, face, busy ? null : remove);
  }

  function draw() {
    const all = shown();
    el.hidden = all.length === 0;
    tiles = new Map(all.map((one) => [one, tiles.get(one) ?? tile(one)]));
    el.replaceChildren(...tiles.values());
    problem.textContent = problems.get(id) ?? '';
    problem.hidden = !problem.textContent;
  }

  function changed(agentId) {
    if (agentId !== id) return;
    draw();
    onChange();
  }

  function complain(agentId, text) {
    const before = problems.get(agentId);
    problems.set(agentId, before && before !== text ? `${before}\n${text}` : text);
  }

  function takeBack(one) {
    const { pictures, files } = drafts.get(id);
    const n = [...pictures, ...files].indexOf(one);
    const isFile = files.includes(one);
    const without = (all) => all.filter((other) => other !== one);
    drafts.set(id, { pictures: without(pictures), files: without(files) });
    problems.delete(id);
    (isFile ? bridge.removeFile : bridge.removePicture)(id, one.id).catch(() => {}); // at worst a copy stays until the chat is deleted
    const hadFocus = el.contains(document.activeElement);
    changed(id);
    if (hadFocus) (el.querySelectorAll('.attached-remove')[Math.min(n, pictures.length + files.length - 2)] ?? add).focus();
  }

  /** Hands one over. Resolves with what the app made of it. */
  async function hand(agentId, file, entry) {
    if (entry.kind === 'files' && !(await turnsOutPicture(file))) return bridge.addFile(agentId, file);
    if (entry.kind === 'files' && drafts.get(agentId).pictures.length >= MOST) throw new Error(`one message can have up to ${MOST} pictures.`);
    entry.kind = 'pictures';
    const data = await fitPicture(file);
    return coming.has(agentId) ? bridge.addPicture(agentId, { name: entry.name, data }) : null;
  }

  async function bring(agentId, file, entry) {
    try {
      const one = await hand(agentId, file, entry);
      if (!coming.has(agentId)) return; // the chat has left the map
      const { kind } = entry;
      const all = drafts.get(agentId)[kind];
      if (!all.some((other) => other.id === one.id)) drafts.set(agentId, { [kind]: [...all, one] });
      if (agentId === id) said.textContent = `${kind === 'files' ? one.name : 'Picture'} added, ${shown().length - comingTo(id).length} in this message`;
    } catch (reason) {
      if (coming.has(agentId)) complain(agentId, `${entry.name || 'The picture'} was not added: ${explain(reason, 'something went wrong. Try again.')}`);
    } finally {
      const left = comingTo(agentId).filter((other) => other !== entry);
      if (coming.has(agentId)) coming.set(agentId, left);
      changed(agentId);
      if (entry.url) URL.revokeObjectURL(entry.url);
    }
  }

  /** Files from anywhere, for the agent on screen. */
  function take(all) {
    const to = id;
    if (to === null || !all.length) return;
    problems.delete(to);
    const left = { pictures: 0, files: 0 };
    for (const file of all) {
      const kind = isPicture(file) ? 'pictures' : 'files';
      if (shownOf(kind).length >= LIMITS[kind]) {
        left[kind]++;
        continue;
      }
      const entry = { kind, name: kind === 'pictures' && FROM_CLIPBOARD.test(file.name) ? '' : file.name, url: kind === 'pictures' ? URL.createObjectURL(file) : '' };
      coming.set(to, [...comingTo(to), entry]);
      queues.set(to, (queues.get(to) ?? Promise.resolve()).then(() => bring(to, file, entry)));
    }
    for (const [kind, count] of Object.entries(left)) {
      if (count) complain(to, `One message can have up to ${LIMITS[kind]} ${kind}. ${count === 1 ? '1 was' : `${count} were`} left out.`);
    }
    changed(to);
  }

  /** Dropping a file anywhere on `place` adds it, and so does pasting one while nothing else in there is being written in. */
  function listen(place, input) {
    const note = h('div', { class: 'drop', hidden: true }, h('p', null, icon('clip'), 'Drop files here to add them'));
    place.append(note);
    const over = (event) => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      note.hidden = false;
    };
    place.addEventListener('dragenter', over);
    place.addEventListener('dragover', over);
    place.addEventListener('dragleave', (event) => {
      if (!place.contains(event.relatedTarget)) note.hidden = true;
    });
    place.addEventListener('drop', (event) => {
      if (note.hidden) return;
      note.hidden = true;
      event.preventDefault();
      take([...event.dataTransfer.files]);
      input.focus({ preventScroll: true });
    });
    document.addEventListener('paste', (event) => {
      const { target } = event;
      const elsewhere = target !== input && (target.closest('input, textarea, dialog') || !(place.contains(target) || target === document.body));
      if (event.defaultPrevented || elsewhere || !input.checkVisibility({ visibilityProperty: true })) return;
      const files = filesOn(event.clipboardData);
      if (!files.length) return;
      event.preventDefault();
      take(files);
      input.focus({ preventScroll: true });
    });
  }

  add.addEventListener('click', () => choose.click());
  choose.addEventListener('change', () => {
    take([...choose.files]);
    choose.value = ''; // so the same one can be chosen again
  });

  return {
    el,
    problem,
    button: h('span', { class: 'attach-holder' }, add, choose, said),
    draw,
    listen,
    count: () => shown().length,
    hasProblem: (agentId) => problems.has(agentId),
    /** Resolves once nothing is being made ready for this agent any more. */
    ready: (agentId) => queues.get(agentId) ?? Promise.resolve(),
    isWaiting: (agentId) => comingTo(agentId).length > 0,
    setAgent(agentId) {
      id = agentId;
      tiles.clear();
      draw();
    },
    clearProblem(agentId) {
      if (problems.delete(agentId)) changed(agentId);
    },
    forget(agentId) {
      coming.delete(agentId);
      queues.delete(agentId);
      problems.delete(agentId);
    },
  };
}
