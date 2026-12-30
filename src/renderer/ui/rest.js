// The moon next to the bell: while another app has the focus, the map is drawn less often, so a game or a video gets more of
// the graphics card. On until somebody turns it off, and the map is itself again the moment this window has the focus.
import { button, setIcon } from './dom.js';

const KEY = 'mission-control.rest';

export function createRest({ root }) {
  let on = localStorage.getItem(KEY) !== 'off';
  let away = !document.hasFocus();
  let listener = () => {};

  const el = button({ class: 'icon-btn rest', 'aria-label': 'Rest the map while you use other apps', onclick: toggle });

  function draw() {
    setIcon(el, on ? 'asleep' : 'moon');
    el.setAttribute('aria-pressed', String(on));
    el.title = on
      ? 'The map rests while you use other apps: it moves less smoothly, so they run better'
      : 'Rest the map while you use other apps. It moves less smoothly then, so they run better';
  }

  function toggle() {
    on = !on;
    localStorage.setItem(KEY, on ? 'on' : 'off');
    draw();
    tell();
  }

  function tell() {
    root.classList.toggle('is-resting', on && away);
    listener(on && away);
  }
  const turn = (gone) => {
    away = gone;
    tell();
  };
  window.addEventListener('blur', () => turn(true));
  window.addEventListener('focus', () => turn(false));

  draw();
  return {
    el,
    /** fn(resting) now and whenever that changes. */
    onChange(fn) {
      listener = fn;
      tell();
    },
  };
}
