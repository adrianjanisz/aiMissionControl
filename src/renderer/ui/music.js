// The music control in the bottom left: mute, volume, and which song.
import { onMicrophone } from './dictation-mic.js';
import { button, explain, h, icon, setIcon, setText } from './dom.js';
import { createPlayer, THEME } from './music-player.js';

const KEY = 'mission-control.music';
const START = { volume: 0.5, muted: false };

function saved() {
  try {
    const { volume, muted } = JSON.parse(localStorage.getItem(KEY)) ?? {};
    return { volume: volume > 0 && volume <= 1 ? volume : START.volume, muted: muted === true };
  } catch {
    return START;
  }
}

export function createMusic({ bridge }) {
  let { volume, muted } = saved(); // `volume` is what unmuting goes back to, so it is never 0
  let settled = volume; // the volume before the slider was last picked up
  let choice = { song: '', own: false };
  let picks = 0; // a new address for every file, so an old one is never replayed

  const player = createPlayer({ onProblem });
  let dictating = false;
  let away = false; // closed to the tray. Minimised, the music goes on
  const hush = () => player.setHushed(dictating || away);
  onMicrophone((open) => {
    dictating = open;
    hush();
  });
  bridge.onEvent((event) => {
    if (event.type !== 'away') return;
    away = event.away;
    hush();
  });

  const mute = button({ class: 'icon-btn', onclick: toggle });
  const slider = h('input', { class: 'music-volume', type: 'range', min: 0, max: 100, step: 1, 'aria-label': 'Music volume' });
  const opener = button({ class: 'icon-btn', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': 'Choose the music', title: 'Choose the music' }, icon('note'));

  const row = (name, about, onclick) =>
    button({ class: 'model-item', role: 'menuitemradio', tabindex: -1, onclick }, name, h('span', { class: 'model-item-about' }, about), icon('tick'));
  const ownName = h('span', { class: 'music-song' });
  const theme = row(h('span', null, 'Event Horizon'), 'Made for this app', () => use(false));
  const own = row(ownName, 'From your PC', () => use(true));
  const choose = button({ class: 'model-item', role: 'menuitem', tabindex: -1, onclick: pick }, 'Choose a song from your PC…');
  const problem = h('p', { class: 'problem', role: 'alert', hidden: true });
  const menu = h('div', { class: 'music-menu', role: 'menu', 'aria-label': 'Music', hidden: true }, theme, own, choose, problem);
  const el = h('div', { class: 'music', role: 'group', 'aria-label': 'Music, sounds and map' }, mute, slider, opener, menu);

  // --- Volume ---
  function drawVolume() {
    const shown = muted ? 0 : Math.round(volume * 100);
    slider.value = shown;
    slider.style.setProperty('--at', `${shown}%`);
    slider.setAttribute('aria-valuetext', muted ? 'Muted' : `${shown}%`);
    setIcon(mute, muted ? 'muted' : 'sound');
    mute.title = muted ? 'Unmute music' : 'Mute music';
    mute.setAttribute('aria-label', mute.title);
    player.setVolume(muted ? 0 : volume);
  }

  function setVolume() {
    drawVolume();
    localStorage.setItem(KEY, JSON.stringify({ volume, muted }));
  }

  function toggle() {
    muted = !muted;
    setVolume();
  }

  slider.addEventListener('input', () => {
    const next = Number(slider.value) / 100;
    muted = next === 0;
    volume = muted ? settled : next; // dragged down to nothing: unmuting brings back what it was before
    setVolume();
  });
  slider.addEventListener('change', () => (settled = volume));

  // --- Song ---
  function drawChoice() {
    own.hidden = !choice.song;
    setText(ownName, choice.song);
    ownName.title = choice.song;
    theme.setAttribute('aria-checked', String(!choice.own));
    own.setAttribute('aria-checked', String(choice.own));
  }

  function say(text) {
    setText(problem, text);
    problem.hidden = text === '';
  }

  /** Takes over what is chosen now. `fresh` when the file itself may be another one. */
  function take(next, fresh = false) {
    choice = next;
    if (fresh) picks++;
    player.play(choice.own ? `/music/song?${picks}` : THEME);
    drawChoice();
  }

  async function use(isOwn) {
    if (isOwn === choice.own) return void close();
    say('');
    try {
      take(await bridge.useSong(isOwn), true);
      close();
    } catch (reason) {
      say(explain(reason, 'The music could not be changed. Try again.'));
    }
  }

  async function pick() {
    say('');
    try {
      const next = await bridge.pickSong();
      if (!next) return;
      take(next, true);
      if (muted) toggle(); // choosing a song means wanting to hear it
      close();
    } catch (reason) {
      say(explain(reason, 'That song could not be opened. Try again.'));
    }
  }

  async function onProblem(address) {
    if (address === THEME) return; // nothing to fall back on, and silence is no reason to interrupt
    const { song } = choice;
    await use(false);
    say(`“${song}” could not be played. It may be protected or damaged. Try an MP3.`);
    open(false);
  }

  // --- Menu ---
  const items = () => [theme, own, choose].filter((item) => !item.hidden);

  function open(focus = true) {
    menu.hidden = false;
    opener.setAttribute('aria-expanded', 'true');
    if (focus) (choice.own ? own : theme).focus({ preventScroll: true });
  }

  function close(refocus = true) {
    if (menu.hidden) return false;
    menu.hidden = true;
    say('');
    opener.setAttribute('aria-expanded', 'false');
    if (refocus) opener.focus({ preventScroll: true });
    return true;
  }

  opener.addEventListener('click', () => (menu.hidden ? open() : close()));
  menu.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.key === 'Tab') return void close(); // back on the button first, so Tab goes on from there
    const all = items();
    const at = all.indexOf(document.activeElement);
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    all.at(next % all.length).focus({ preventScroll: true });
  });
  menu.addEventListener('focusout', ({ relatedTarget: to }) => to && !el.contains(to) && close(false));
  document.addEventListener('pointerdown', (event) => !el.contains(event.target) && close(false));

  drawChoice();
  bridge.music().then(take, () => take(choice)).then(drawVolume);

  return {
    el,
    player,
    /** Closes the menu. False when it was not open. */
    back: () => close(),
  };
}
