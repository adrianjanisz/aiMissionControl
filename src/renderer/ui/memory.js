// How full Claude's memory of a chat is, next to the model. Claude keeps a chat word for word until there is no more
// room, and then a summary of the older part.
import { h, setText } from './dom.js';
import { memoryLevel, memoryShare, memoryWords } from './words.js';

export function createMemory() {
  const number = h('span', { class: 'memory-number' });
  const words = h('span', { class: 'sr' });
  const el = h('span', { class: 'memory', hidden: true }, h('span', { class: 'memory-ring', 'aria-hidden': 'true' }), number, words);

  return {
    el,
    /** memory: see Memory in docs/CONTRACT.md, or null */
    set(memory) {
      el.hidden = !memory;
      if (!memory) return;
      const share = memoryShare(memory);
      el.dataset.level = memoryLevel(share);
      el.style.setProperty('--share', share / 100);
      setText(number, `${share}%`);
      const about = memoryWords(memory);
      setText(words, about);
      if (el.title !== about) el.title = about;
    },
  };
}
