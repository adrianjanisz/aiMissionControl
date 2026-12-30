// Files that go along with a message, as small tiles: above the message box, and in the conversation.
import { aboutFile, kindOf } from '../file-kinds.js';
import { h, icon } from './dom.js';

/** One tile, with its name in `name`. */
export function createFileTile(file) {
  const name = h('span', { class: 'file-name' }, file.name);
  const el = h('div', { class: 'file-tile', title: file.path || null }, icon(kindOf(file).icon), h('span', { class: 'file-words' }, name, h('span', { class: 'file-about' }, aboutFile(file))));
  return { el, name };
}

/** The files of one message. names(): the elements with their names, so they can be searched. places(): what opens them. */
export function createSentFiles() {
  const el = h('div', { class: 'files', hidden: true });
  let drawn;
  let tiles = []; // [{ el, name, path }]
  return {
    el,
    names: () => tiles.map((tile) => tile.name),
    places: () => tiles.map(({ el: tile, path }) => ({ el: tile, name: path })),
    update({ files }) {
      if (files === drawn) return;
      drawn = files;
      tiles = (files ?? []).map((file) => ({ ...createFileTile(file), path: file.path }));
      el.hidden = tiles.length === 0;
      el.replaceChildren(...tiles.map((tile) => tile.el));
    },
  };
}
