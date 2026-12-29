// How much of the Claude plan is used, always in the title bar. The card behind it has every limit and when it resets.
import { button, h, icon, setText } from './dom.js';
import { aboutLimit, timeAgo, usedNow } from './words.js';

const IN_BAR = ['five_hour', 'seven_day'];
const TICK = 30_000; // how often the ages and resets are looked at again
const OPEN_AFTER = 120; // ms the mouse has to rest on it, so passing over it opens nothing
const CLOSE_AFTER = 200; // time to get from the button to the card

const levelOf = (used) => (used >= 100 ? 'full' : used >= 90 ? 'high' : used >= 75 ? 'warm' : 'normal');

function createMeter() {
  const fill = h('span');
  const el = h('span', { class: 'limit-meter' }, fill);
  return { el, set: (used) => (fill.style.width = `${used}%`) };
}

export function createLimits({ bridge }) {
  const opener = button({ class: 'limits-open', 'aria-expanded': 'false', 'aria-describedby': 'limits-card' });
  const list = h('ul', { class: 'limits-list' });
  const age = h('p', { class: 'limits-age' });
  const card = h('div', { class: 'limits-card', id: 'limits-card', role: 'group', 'aria-label': 'Claude limits', hidden: true }, h('h2', null, 'Claude limits'), list, age);
  const el = h('div', { class: 'limits', hidden: true }, opener, card);

  let limits = [];
  let drawn = '';
  let parts = []; // { limit, draw(now) }
  let held = false; // opened on purpose, so it stays when the mouse leaves
  let timer = 0;

  function inBar(limit) {
    const meter = createMeter();
    const number = h('span', { class: 'limit-number' });
    const part = h('span', { class: 'limit' }, icon('error'), h('span', { class: 'limit-name' }, limit.name), meter.el, number);
    opener.append(part);
    return (used) => {
      part.dataset.level = levelOf(used);
      meter.set(used);
      setText(number, used >= 100 ? 'used up' : `${used}%`);
    };
  }

  function inCard(limit) {
    const meter = createMeter();
    const number = h('span', { class: 'limit-number' });
    const about = h('p', { class: 'limit-about' });
    const row = h('li', { class: 'limit-row' }, h('p', { class: 'limit-top' }, icon('error'), h('span', { class: 'limit-name' }, limit.name), number), meter.el, about);
    list.append(row);
    return (used, now) => {
      row.dataset.level = levelOf(used);
      meter.set(used);
      setText(number, `${used}% used`);
      setText(about, aboutLimit(limits.find((other) => other.id === limit.id), now));
    };
  }

  function build() {
    const key = JSON.stringify(limits.map(({ id, name }) => [id, name]));
    if (key === drawn) return;
    drawn = key;
    opener.replaceChildren();
    list.replaceChildren();
    parts = limits.map((limit) => {
      const views = [IN_BAR.includes(limit.id) && inBar(limit), inCard(limit)].filter(Boolean);
      return { id: limit.id, draw: (used, now) => views.forEach((view) => view(used, now)) };
    });
  }

  function draw() {
    build();
    el.hidden = !limits.some((limit) => IN_BAR.includes(limit.id));
    if (el.hidden) {
      close();
      return;
    }
    const now = Date.now();
    const words = parts.map(({ id, draw: show }) => {
      const limit = limits.find((other) => other.id === id);
      const used = usedNow(limit, now);
      show(used, now);
      return IN_BAR.includes(id) ? ` ${limit.name}: ${used}% used.` : '';
    });
    opener.setAttribute('aria-label', `Claude limits.${words.join('')}`);
    setText(age, `Checked ${timeAgo(Math.min(...limits.map((limit) => limit.at)), now)}`);
  }

  // --- The card ---
  function open(hold = false) {
    clearTimeout(timer);
    held ||= hold;
    if (!card.hidden || el.hidden) return;
    draw();
    card.hidden = false;
    opener.setAttribute('aria-expanded', 'true');
  }

  function close() {
    clearTimeout(timer);
    held = false;
    card.hidden = true;
    opener.setAttribute('aria-expanded', 'false');
  }

  card.addEventListener('mousedown', (event) => event.preventDefault()); // a click in it leaves the focus where it is
  opener.addEventListener('click', () => (held ? close() : open(true)));
  opener.addEventListener('focus', () => opener.matches(':focus-visible') && open(true));
  el.addEventListener('focusout', close);
  el.addEventListener('pointerenter', () => {
    clearTimeout(timer);
    timer = setTimeout(open, OPEN_AFTER);
  });
  el.addEventListener('pointerleave', () => {
    clearTimeout(timer);
    if (!held) timer = setTimeout(close, CLOSE_AFTER);
  });
  document.addEventListener('pointerdown', (event) => !el.contains(event.target) && close());

  function take(next) {
    limits = Array.isArray(next) ? next : [];
    draw();
  }

  let told = false; // an event is newer than the first answer
  bridge.onEvent((event) => {
    if (event.type !== 'limits') return;
    told = true;
    take(event.limits);
  });
  bridge.limits().then((first) => told || take(first), () => {}); // without them there is just nothing to show
  setInterval(draw, TICK);

  return {
    el,
    /** Closes the card. False when it was not open, or only because the mouse is on it. */
    back() {
      const wasHeld = held;
      close();
      return wasHeld;
    },
  };
}
