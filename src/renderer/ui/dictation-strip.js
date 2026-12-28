// What dictation has to show: the offer to download, the download, the recording, and what went wrong.
// It sits right under the box it writes into.
import { button, h, icon, setText } from './dom.js';

const megabytes = (bytes) => `${Math.round(bytes / 1e7) * 10} MB`;

/** The last few seconds of sound, drawn as they come in. */
function createTrace() {
  const canvas = h('canvas', { class: 'dictation-trace', 'aria-hidden': 'true' });
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let levels = [];
  let colour = '';

  function draw() {
    const scale = window.devicePixelRatio;
    const width = Math.round(canvas.clientWidth * scale);
    const height = Math.round(canvas.clientHeight * scale);
    if (!width || !height) return;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    colour ||= getComputedStyle(canvas).color;
    const paint = canvas.getContext('2d');
    paint.clearRect(0, 0, width, height);
    paint.fillStyle = colour;
    if (still.matches) {
      // One bar that grows with the sound, instead of a moving picture.
      const thick = Math.round(6 * scale);
      paint.globalAlpha = 0.25;
      paint.fillRect(0, (height - thick) / 2, width, thick);
      paint.globalAlpha = 1;
      paint.fillRect(0, (height - thick) / 2, width * (levels.at(-1) ?? 0), thick);
      return;
    }
    const bar = 2 * scale;
    const step = 4 * scale;
    const room = Math.floor(width / step);
    for (let n = 0; n < room; n++) {
      const tall = Math.max(bar, (levels.at(n - room) ?? 0) * height);
      paint.fillRect(Math.round(width - (room - n) * step), (height - tall) / 2, bar, tall);
    }
  }

  return {
    el: canvas,
    clear() {
      levels = [];
      draw();
    },
    /** decibels: 0 is as loud as it gets, -60 is a quiet room. */
    add(decibels) {
      levels.push(Math.min(1, Math.max(0, (decibels + 56) / 44)));
      if (levels.length > 400) levels = levels.slice(-200);
      draw();
    },
  };
}

export function createStrip({ onCancel, onDownload, onCancelDownload, onClose }) {
  const el = h('div', { class: 'dictation-strip', hidden: true });
  const trace = createTrace();
  const phase = h('span', { class: 'dictation-phase' });
  const time = h('span', { class: 'dictation-time' });
  const cancel = button({ class: 'btn dictation-cancel', title: 'Discard (Esc)', onclick: () => onCancel() }, 'Cancel');
  const settled = h('span');
  const open = h('span', { class: 'dictation-open' });
  const words = h('p', { class: 'dictation-words', hidden: true }, settled, open);
  const hint = h('p', { class: 'dictation-hint' });
  const session = [h('div', { class: 'dictation-top' }, phase, trace.el, time, cancel), words, hint];
  let timer = 0;

  // The box keeps the keyboard while these are clicked.
  el.addEventListener('mousedown', (event) => event.preventDefault());

  function show(state, ...content) {
    clearTimeout(timer);
    el.dataset.state = state;
    el.replaceChildren(...content);
    el.hidden = false;
  }

  function hide() {
    clearTimeout(timer);
    el.hidden = true;
    el.dataset.state = '';
    el.replaceChildren();
  }

  function setPhase(text, picture) {
    phase.replaceChildren(...(picture ? [icon(picture)] : [h('span', { class: 'dictation-light' })]), text);
  }

  const bar = h('div', { class: 'dictation-bar', role: 'progressbar', 'aria-label': 'Download', 'aria-valuemin': 0, 'aria-valuemax': 100 }, h('span'));
  const amount = h('span', { class: 'dictation-time' });
  const stopDownload = button({ class: 'btn', onclick: () => onCancelDownload() }, 'Cancel');

  return {
    el,
    hide,
    get state() {
      return el.dataset.state ?? '';
    },

    // --- Recording ---
    starting() {
      setPhase('Starting');
      setText(time, '');
      setText(settled, '');
      setText(open, '');
      setText(hint, '');
      words.hidden = true;
      hint.hidden = false;
      show('recording', ...session);
      trace.clear();
    },
    recording() {
      setPhase('Listening');
      setText(time, '0:00');
    },
    setSound(decibels, seconds) {
      trace.add(decibels);
      setText(time, `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`);
    },
    setHint: (text) => setText(hint, text),
    setWords(before, now) {
      setText(settled, before);
      setText(open, now && before ? ` ${now}` : now);
      words.hidden = !before && !now;
      hint.hidden = !words.hidden;
      words.scrollTop = words.scrollHeight;
    },
    writing() {
      setPhase('Writing it down', 'working');
      setText(hint, '');
      el.dataset.state = 'writing';
    },

    // --- Messages ---
    /** Goes away by itself. */
    note(text) {
      show('note', h('p', null, text));
      timer = setTimeout(hide, 8000);
    },
    problem(text) {
      show('problem', h('p', { class: 'problem', role: 'alert' }, text));
    },

    // --- The speech model ---
    offer({ size, state, message }) {
      const failed = state === 'failed';
      const text = failed ? message : `Dictation runs on your PC, so your voice stays here. It needs a one-time ${megabytes(size)} download.`;
      const go = button({ class: 'btn primary', onclick: () => onDownload() }, failed ? 'Try again' : 'Download');
      const no = button({ class: 'btn', onclick: () => onClose() }, 'Not now');
      show('offer', h('p', failed ? { class: 'problem', role: 'alert' } : null, text), h('div', { class: 'dictation-actions' }, go, no));
      return go;
    },
    downloading({ progress, size }) {
      const part = Math.floor(progress * 100);
      if (el.dataset.state !== 'downloading') {
        show('downloading', h('p', null, 'Downloading what dictation needs. You can keep working.'), h('div', { class: 'dictation-actions' }, bar, amount, stopDownload));
      }
      bar.setAttribute('aria-valuenow', part);
      bar.firstChild.style.transform = `scaleX(${progress})`;
      setText(amount, `${part}% of ${megabytes(size)}`);
    },
  };
}
