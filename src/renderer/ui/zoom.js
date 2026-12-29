// Says how large everything is, for a moment after it was changed. The window itself does the zooming, see src/main/zoom.js.
import { h, setText } from './dom.js';

const SHOWN = 1400; // ms

export function createZoomNote({ bridge }) {
  const el = h('div', { class: 'zoom-note', role: 'status' });
  let timer = 0;

  bridge.onEvent((event) => {
    if (event.type !== 'zoom') return;
    setText(el, event.full ? `${event.percent}% is the most that fits in this window` : `${event.percent}%`);
    el.classList.add('shown');
    clearTimeout(timer);
    timer = setTimeout(() => el.classList.remove('shown'), event.full ? SHOWN * 2 : SHOWN);
  });
  return el;
}
