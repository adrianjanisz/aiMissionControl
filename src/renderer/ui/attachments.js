// Pictures for the next message: pasted, dropped or chosen, and shown above the text until they are sent.
import { KINDS, MOST } from '../picture-kinds.js';
import { button, explain, h, icon } from './dom.js';
import { fitPicture } from './fit-picture.js';
import { addressOf, createThumb } from './pictures.js';

const FROM_CLIPBOARD = /^image\.png$/; // what a pasted screenshot is always called

/** Word and Excel put a picture of the text next to it. Then the text is what is meant. */
const filesOn = (clipboard) => (clipboard.getData('text/plain').trim() ? [] : [...clipboard.files]);

/**
 * drafts    see drafts.js. The pictures of a message are kept there, next to its text
 * onChange  called whenever there are more or fewer
 */
export function createAttachments({ bridge, drafts, viewer, onChange }) {
  const el = h('div', { class: 'attached', role: 'group', 'aria-label': 'Pictures for this message', hidden: true });
  const problem = h('p', { class: 'problem attach-problem', role: 'alert', hidden: true });
  const choose = h('input', { type: 'file', accept: Object.values(KINDS).join(), multiple: true, hidden: true, tabindex: -1 });
  const said = h('span', { class: 'sr', role: 'status' });
  const add = button({ class: 'icon-btn attach', 'aria-label': 'Add pictures', title: 'Add pictures. You can also paste or drop them' }, icon('picture'));

  const coming = new Map(); // agent id -> [{ name, url }], being made ready
  const queues = new Map(); // agent id -> the promise of the last one, so they stay in order
  const problems = new Map(); // agent id -> text
  let tiles = new Map(); // picture, or what is coming -> its tile on the page
  let id = null;

  const comingTo = (agentId) => coming.get(agentId) ?? [];

  /** Everything above the box, also what is still being made ready. */
  const shown = () => [...drafts.get(id).pictures, ...comingTo(id)];
  const sourceOf = (one) => (comingTo(id).includes(one) ? one.url : addressOf(id, one));

  function open(one) {
    const all = shown();
    viewer.open(all.map((other) => ({ src: sourceOf(other), name: other.name || 'Picture' })), all.indexOf(one));
  }

  function tile(one) {
    const words = one.name || 'picture';
    const busy = comingTo(id).includes(one);
    const remove = button({ class: 'attached-remove', 'aria-label': `Remove ${words}`, title: 'Remove', onclick: () => takeBack(one) }, icon('close'));
    remove.addEventListener('mousedown', (event) => event.preventDefault());
    const thumb = createThumb({ src: sourceOf(one), name: one.name || 'Picture', label: `Open ${words}`, onOpen: () => open(one) });
    return h('div', { class: busy ? 'attached-one busy' : 'attached-one', 'aria-busy': busy ? 'true' : null }, thumb, busy ? null : remove);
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

  function takeBack(picture) {
    const { pictures } = drafts.get(id);
    const n = pictures.indexOf(picture);
    drafts.set(id, { pictures: pictures.filter((other) => other !== picture) });
    problems.delete(id);
    bridge.removePicture(id, picture.id).catch(() => {}); // at worst a file stays until the chat is deleted
    const hadFocus = el.contains(document.activeElement);
    changed(id);
    if (hadFocus) (el.querySelectorAll('.attached-remove')[Math.min(n, pictures.length - 2)] ?? add).focus();
  }

  async function bring(agentId, file, entry) {
    try {
      const data = await fitPicture(file);
      if (!coming.has(agentId)) return;
      const picture = await bridge.addPicture(agentId, { name: entry.name, data });
      if (!coming.has(agentId)) return; // the chat has left the map
      const { pictures } = drafts.get(agentId);
      if (!pictures.some((other) => other.id === picture.id)) drafts.set(agentId, { pictures: [...pictures, picture] });
      if (agentId === id) said.textContent = `Picture added, ${drafts.get(id).pictures.length} in this message`;
    } catch (reason) {
      if (coming.has(agentId)) complain(agentId, `${entry.name || 'The picture'} was not added: ${explain(reason, 'something went wrong. Try again.')}`);
    } finally {
      const left = comingTo(agentId).filter((other) => other !== entry);
      if (coming.has(agentId)) coming.set(agentId, left);
      changed(agentId);
      URL.revokeObjectURL(entry.url);
    }
  }

  /** Files from anywhere, for the agent on screen. */
  function take(all) {
    const to = id;
    if (to === null || !all.length) return;
    problems.delete(to);
    const isOther = (file) => file.type !== '' && !file.type.startsWith('image/');
    const others = all.filter(isOther);
    const files = all.filter((file) => !isOther(file));
    if (others.length) complain(to, `${others.length === 1 ? `${others[0].name} was` : `${others.length} files were`} not added: only PNG, JPEG, GIF and WebP pictures work.`);
    const free = Math.max(0, MOST - drafts.get(to).pictures.length - comingTo(to).length);
    if (files.length > free) complain(to, `One message can have up to ${MOST} pictures. ${files.length - free === 1 ? '1 was' : `${files.length - free} were`} left out.`);
    for (const file of files.slice(0, free)) {
      const entry = { name: FROM_CLIPBOARD.test(file.name) ? '' : file.name, url: URL.createObjectURL(file) };
      coming.set(to, [...comingTo(to), entry]);
      queues.set(to, (queues.get(to) ?? Promise.resolve()).then(() => bring(to, file, entry)));
    }
    changed(to);
  }

  /** Dropping a file anywhere on `place` adds it, and so does pasting one while nothing else in there is being written in. */
  function listen(place, input) {
    const note = h('div', { class: 'drop', hidden: true }, h('p', null, icon('picture'), 'Drop pictures here to add them'));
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
