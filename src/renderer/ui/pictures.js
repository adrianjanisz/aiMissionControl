// Pictures in the conversation: small ones in place, and one large over the app.
import { button, h, icon, setText } from './dom.js';

const IN_A_ROW = 5; // places in the row under a closed run of steps

/** The fake bridge has no files, so its pictures bring their own address. */
export const addressOf = (owner, picture) => picture.url ?? `/picture/${owner}/${picture.id}`;

const nameOf = (picture) => picture.name || 'Picture';

/** One picture over the whole app. Esc or a click closes it, the arrow keys go to its neighbours. */
export function createViewer() {
  const image = h('img', { class: 'viewer-picture', draggable: 'false' });
  const lost = h('p', { class: 'viewer-lost', hidden: true }, 'This picture is not there any more.');
  const before = button({ class: 'icon-btn viewer-step', 'aria-label': 'Previous picture', title: 'Previous (Left arrow)' }, icon('chevron', 'turned'));
  const after = button({ class: 'icon-btn viewer-step', 'aria-label': 'Next picture', title: 'Next (Right arrow)' }, icon('chevron'));
  const shut = button({ class: 'icon-btn', 'aria-label': 'Close', title: 'Close (Esc)' }, icon('close'));
  const name = h('span', { class: 'viewer-name' });
  const count = h('span', { class: 'viewer-count' });
  const foot = h('div', { class: 'viewer-foot' }, h('p', { class: 'viewer-words', role: 'status' }, name, count), shut);
  const el = h('dialog', { class: 'viewer', 'aria-label': 'Picture', tabindex: -1 }, before, h('div', { class: 'viewer-stage' }, image, lost), after, foot);

  let list = []; // { src, name }
  let at = 0;
  let returnTo = null;

  function show(n) {
    at = n;
    const { src, name: words } = list[at];
    lost.hidden = true;
    image.hidden = false;
    image.src = src;
    image.alt = words;
    setText(name, words);
    setText(count, list.length > 1 ? `${at + 1} of ${list.length}` : '');
    before.hidden = after.hidden = list.length < 2;
    before.disabled = at === 0;
    after.disabled = at === list.length - 1;
    if (!el.contains(document.activeElement)) el.focus(); // the button that was pressed has just been switched off
  }

  const step = (by) => list[at + by] && show(at + by);

  function close() {
    if (el.open) el.close();
  }

  image.addEventListener('error', () => {
    image.hidden = true;
    lost.hidden = false;
  });
  before.addEventListener('click', () => step(-1));
  after.addEventListener('click', () => step(1));
  el.addEventListener('click', (event) => event.target.closest('.viewer-step, .viewer-words') || close());
  el.addEventListener('keydown', (event) => {
    event.stopPropagation(); // nothing behind it should react
    const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (by) step(by);
    else if (event.key === 'Escape') close();
    else return;
    event.preventDefault();
  });
  el.addEventListener('close', () => {
    image.removeAttribute('src');
    if (returnTo?.isConnected) returnTo.focus({ preventScroll: true });
    returnTo = null;
  });

  return {
    el,
    close,
    /** pictures: { src, name }[], and the one to start with. */
    open(pictures, start) {
      if (!pictures[start]) return;
      list = pictures;
      returnTo = document.activeElement;
      if (!el.open) el.showModal();
      show(start);
      el.focus();
    },
  };
}

/** Fits it in a box without making it larger, and gives it that room before it has loaded, so nothing jumps. */
function room(image, { width, height }, [most, high]) {
  const scale = Math.min(1, most / width, high / height);
  const side = (length) => `${Math.max(28, Math.round(length * scale))}px`;
  image.style.width = side(width);
  image.style.height = side(height);
}

/** A small picture that opens large. `box` is the most room it gets; without one it fills its place. */
export function createThumb({ src, name, label, size, box, onOpen }) {
  const image = h('img', { alt: '', loading: 'lazy', decoding: 'async', draggable: 'false' });
  if (box) room(image, size, box);
  const el = button({ class: 'thumb', 'aria-label': label, title: name, onclick: onOpen }, image);
  image.addEventListener('error', () => el.classList.add('lost'));
  image.src = src;
  // The box you are writing in keeps the keyboard, and has it back when the picture closes.
  el.addEventListener('mousedown', (event) => event.preventDefault());
  return el;
}

function more(count, onOpen) {
  const el = button({ class: 'thumb more', 'aria-label': `Open the ${count} pictures before these`, title: `${count} more before these`, onclick: onOpen }, `+${count}`);
  el.addEventListener('mousedown', (event) => event.preventDefault());
  return el;
}

/** What the conversation needs: owner() is the agent on screen and items() its messages. */
export function createPictures({ viewer, owner, items }) {
  function open(item, n) {
    const all = items().flatMap((other) => (other.pictures ?? []).map((picture, at) => ({ picture, at, item: other.id })));
    const start = all.findIndex((entry) => entry.item === item && entry.at === n);
    viewer.open(all.map(({ picture }) => ({ src: addressOf(owner(), picture), name: nameOf(picture) })), start);
  }

  const thumb = (item, n, box) => {
    const picture = item.pictures[n];
    return createThumb({
      src: addressOf(owner(), picture), name: nameOf(picture), size: picture, box,
      label: `Open ${picture.name || 'picture'}`, onOpen: () => open(item.id, n),
    });
  };

  return {
    /** Every picture of one item, in the shape it has. sizes: the most room for one alone, for a few, and for each of a crowd. */
    createShown({ one, few, crowd = few }) {
      const el = h('div', { class: 'shown', hidden: true });
      let drawn;
      return {
        el,
        update(item) {
          if (item.pictures === drawn) return;
          drawn = item.pictures;
          el.hidden = !drawn?.length;
          const count = drawn?.length ?? 0;
          const box = count === 1 ? one : count < 5 ? few : crowd;
          el.replaceChildren(...(drawn ?? []).map((_picture, n) => thumb(item, n, box)));
        },
      };
    },

    /** The newest pictures of a run of steps in one quiet row, for when the run is closed. */
    createRow() {
      const el = h('div', { class: 'shown-row', hidden: true });
      let drawn = 0;
      let thumbs = new Map(); // kept while they stay in the row, so they do not blink when one is added
      return {
        el,
        update(steps, visible) {
          const all = visible ? steps.flatMap((item) => (item.pictures ?? []).map((_picture, n) => ({ item, n, key: `${item.id}/${n}` }))) : [];
          el.hidden = all.length === 0;
          if (el.hidden || all.length === drawn) return;
          drawn = all.length;
          const rest = all.length > IN_A_ROW ? all.length - IN_A_ROW + 1 : 0;
          thumbs = new Map(all.slice(rest).map(({ item, n, key }) => [key, thumbs.get(key) ?? thumb(item, n)]));
          el.replaceChildren(...thumbs.values());
          if (rest) el.prepend(more(rest, () => open(all[0].item.id, all[0].n)));
        },
      };
    },
  };
}
