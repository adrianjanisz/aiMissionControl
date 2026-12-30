// HTML labels over the scene. Real buttons, so Tab and Enter work. They sit on whole pixels, keep out of each
// other's way, and step back when they are far off, behind the hole, or not the subject. Moons have one too: it is there
// for the keyboard all the time, but only seen while its moon is pointed at, or beside an open chat if there is room.
import { STATUS_WORDS, helperWords } from './palette.js';
import { isCovered } from './pick.js';

// How much a label says: all of it (name, folder, activity), the name alone, or the name cut short when it is that or no label at all.
const FULL = 0, SLIM = 1, TINY = 2;
const TINY_WIDTH = 128; // as .is-tiny in space.css
const GAP = 6;          // free space kept around every label
const HOLD = 14;        // decisions a label stands by its side for; after that it may drift back to a better one
const SETTLE = 0.11;    // seconds between layout decisions; positions follow every frame
const PLACES = ['below', 'above', 'right', 'left', 'low', 'high'];
const MOON_PLACES = 4;  // the first of those
const REST = 9;         // decisions a moon's name stays away after it had to make room

const folderName = (cwd) => String(cwd ?? '').split(/[\\/]/).filter(Boolean).at(-1) ?? '';

function folderIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 12 12');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M1.2 9.6V2.6h3.3l1.2 1.5h5.1v5.5z');
  svg.append(path);
  return svg;
}

function span(className) {
  const element = document.createElement('span');
  element.className = className;
  return element;
}

export class Labels {
  /** onSelect(id, helperId?). onHover: the label the pointer is on, 'core', or null. */
  constructor(container, { onSelect, onCore, onHover }) {
    this.onSelect = onSelect;
    this.onHover = onHover;
    this.layer = document.createElement('div');
    this.layer.className = 'space-labels';
    this.core = document.createElement('button');
    this.core.type = 'button';
    this.core.className = 'space-core';
    this.core.textContent = 'New agent';
    this.core.addEventListener('click', onCore);
    this.core.addEventListener('pointerenter', () => onHover('core'));
    this.core.addEventListener('pointerleave', () => onHover(null));
    this.layer.append(this.core);
    container.append(this.layer);
    this.items = new Set();
    // Widths change when the fonts arrive.
    this.remeasure = () => {
      for (const label of this.items) for (const one of [label, ...label.moons]) one.stale = true;
    };
    document.fonts.addEventListener('loadingdone', this.remeasure);
    this.order = []; // reused every pass
    this.names = []; // the moons' names that are up
    this.since = 0;
    this.coreX = NaN;
    this.coreY = NaN;
  }

  add(agent) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'space-label';
    const name = span('space-label-name');
    const mark = document.createElement('i');
    mark.className = 'space-label-mark';
    mark.setAttribute('aria-hidden', 'true');
    const text = span('space-label-text');
    name.append(mark, text);
    const activity = span('space-label-activity');
    const folder = span('space-label-folder');
    const where = span('space-label-text');
    folder.append(folderIcon(), where);
    button.append(name, folder, activity);
    const label = {
      id: agent.id, button, text, activity, folder, where, moons: [],
      name: null, doing: null, status: null, cwd: null, withFolder: true,
      x: 0, y: 0, radius: 0, reach: 0, grip: 0, depth: 0, solid: false, strength: 1, // set by the scene every frame
      shown: false, urgent: false, subject: false, aside: false, tight: false,
      fullWidth: 0, fullHeight: 0, slimWidth: 0, slimHeight: 0, stale: true,
      place: 0, held: 0, size: FULL, fits: true, dx: 0, dy: 0, atX: 0, atY: 0,
      left: NaN, top: NaN, opacity: -1, visible: null, wasSize: null, wasAside: null, wasSubject: null, hot: false, wasHot: false, fresh: true,
    };
    button.addEventListener('click', () => this.onSelect(label.id));
    button.addEventListener('pointerenter', () => this.onHover(label));
    button.addEventListener('pointerleave', () => this.onHover(null));
    this.layer.append(button);
    this.items.add(label);
    return label;
  }

  /** Puts an agent's words into its label. Cheap when nothing changed. A system shows its folder once, in the middle. */
  write(label, agent, withFolder = true) {
    const doing = agent.activity || '';
    if (label.name === agent.name && label.doing === doing && label.status === agent.status && label.cwd === agent.cwd && label.withFolder === withFolder) return;
    if (label.name !== agent.name) label.text.textContent = agent.name;
    if (label.doing !== doing) label.activity.textContent = doing;
    if (label.status !== agent.status) label.button.dataset.status = agent.status;
    const place = folderName(agent.cwd);
    label.where.textContent = place;
    label.folder.hidden = place === '' || !withFolder;
    label.button.title = agent.cwd ?? '';
    label.withFolder = withFolder;
    label.cwd = agent.cwd;
    label.name = agent.name;
    label.doing = doing;
    label.status = agent.status;
    label.urgent = agent.status === 'needs';
    label.stale = true;
    label.button.setAttribute('aria-label', [agent.name, STATUS_WORDS[agent.status] ?? agent.status, doing, place && `folder ${place}`].filter(Boolean).join(', '));
  }

  remove(label) {
    this.writeMoons(label, []);
    label.button.remove();
    this.items.delete(label);
  }

  /** Gives every moon that is there to stay a label of its own, right after its planet's. */
  writeMoons(label, moons) {
    for (let n = label.moons.length - 1; n >= 0; n--) {
      const tag = label.moons[n];
      if (!tag.moon.leaving && moons.includes(tag.moon)) continue;
      const { button } = tag;
      if (button === document.activeElement) label.button.focus();
      if (button.matches(':hover')) this.onHover(null); // it will not say so itself
      button.remove();
      label.moons.splice(n, 1);
    }
    for (const moon of moons) {
      if (moon.leaving) continue;
      let tag = label.moons.find((other) => other.moon === moon);
      if (!tag) {
        tag = this.addMoon(label, moon);
        (label.moons.at(-1) ?? label).button.after(tag.button);
        label.moons.push(tag);
      }
      const { name, kind } = moon.helper;
      const doing = helperWords(moon.helper);
      if (tag.name === name && tag.doing === doing && tag.planet === label.name) continue;
      tag.text.textContent = name;
      tag.activity.textContent = doing;
      tag.button.setAttribute('aria-label', [name, `${kind === 'command' ? 'background command' : 'helper'} of ${label.name}`, doing].join(', '));
      tag.name = name;
      tag.doing = doing;
      tag.planet = label.name;
      tag.stale = true;
    }
  }

  addMoon(label, moon) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'space-moon';
    const text = span('space-moon-name');
    const activity = span('space-label-activity');
    button.append(text, activity);
    const tag = {
      id: moon.id, moon, button, text, activity,
      name: null, doing: null, planet: null,
      x: 0, y: 0, radius: 0, reach: 0, depth: 0, solid: false, hot: false, // set by the scene every frame
      held: false, near: false, rest: 0,
      fullWidth: 0, fullHeight: 0, slimWidth: 0, slimHeight: 0, stale: true,
      place: 0, boxX: 0, boxY: 0, boxW: 0, boxH: 0,
      left: NaN, top: NaN, wasHot: false, on: false, slim: false, hidden: false,
    };
    button.addEventListener('click', () => this.onSelect(label.id, tag.id));
    button.addEventListener('pointerenter', () => this.onHover(tag));
    button.addEventListener('pointerleave', () => this.onHover(null));
    button.addEventListener('focus', () => { tag.held = button.matches(':focus-visible'); });
    button.addEventListener('blur', () => { tag.held = false; });
    return tag;
  }

  /** coreX and coreY are where the hole's label belongs. coreAlways: keep it up when there is nothing else to click. */
  update(dt, { width, height, inset, coreX, coreY, coreOn, coreAlways }) {
    right = width - EDGE;
    this.measure();
    this.since += dt;
    const decide = this.since > SETTLE;
    if (decide) {
      this.since = 0;
      this.arrange(width, height);
    }
    const ease = 1 - Math.exp(-dt * 9);
    for (const label of this.items) this.move(label, ease, width, height);
    right = width - inset - EDGE;
    if (decide) this.nameMoons(height);
    for (const label of this.items) for (const tag of label.moons) this.moveMoon(tag, label, height);

    if (!(Math.abs(coreX - this.coreX) <= 0.75 && Math.abs(coreY - this.coreY) <= 0.75)) {
      this.coreX = Math.round(coreX);
      this.coreY = Math.round(coreY);
      this.core.style.transform = `translate(${this.coreX}px, ${this.coreY}px) translate(-50%, 0)`;
    }
    this.toggle(this.core, 'is-on', coreOn || coreAlways);
    this.toggle(this.core, 'is-inviting', coreAlways);
  }

  toggle(element, name, on) {
    if (element.classList.contains(name) !== on) element.classList.toggle(name, on);
  }

  /** Reads sizes only after words changed, all at once, so the page lays out at most once. */
  measure() {
    let any = false;
    for (const label of this.items) if (label.stale) { label.button.classList.remove('is-slim', 'is-tiny'); any = true; }
    if (!any) return;
    for (const label of this.items) {
      if (!label.stale) continue;
      label.fullWidth = label.button.offsetWidth;
      label.fullHeight = label.button.offsetHeight;
      label.slimWidth = Math.min(label.fullWidth, label.text.parentElement.offsetWidth + 22);
      label.slimHeight = label.fullHeight - label.activity.offsetHeight - label.folder.offsetHeight;
      label.wasSize = FULL;
      label.stale = false;
    }
  }

  /** The same for one moon, when it is about to show. */
  measureMoon(tag) {
    tag.stale = false;
    const { button, text } = tag;
    button.classList.remove('is-slim');
    button.title = text.scrollWidth > text.clientWidth ? tag.name : '';
    tag.fullWidth = button.offsetWidth;
    tag.fullHeight = button.offsetHeight;
    tag.slimWidth = Math.min(tag.fullWidth, text.offsetWidth + 16);
    tag.slimHeight = tag.fullHeight - tag.activity.offsetHeight;
    button.classList.toggle('is-slim', tag.slim);
  }

  /** Chooses a side for every label, the most important first. */
  arrange(width, height) {
    const { order } = this;
    order.length = 0;
    for (const label of this.items) {
      if (!label.shown) continue;
      const half = label.fullWidth / 2;
      label.tight = Math.min(label.x - half - EDGE, right - label.x - half) < (label.tight ? 14 : 0);
      order.push(label);
    }
    order.sort(byImportance);
    for (let n = 0; n < order.length; n++) {
      const label = order[n];
      const last = label.slimWidth > TINY_WIDTH ? TINY : SLIM;
      const loyalty = label.fresh ? 0 : label.held < HOLD ? 1.6 : 0.3;
      let best = -1, bestCost = Infinity, bestSize = FULL;
      for (let size = FULL; size <= last && bestCost > (size === TINY ? 900 : 5); size++) {
        for (let k = 0; k < PLACES.length; k++) {
          let cost = k * 0.5 + size * 4 - (k === label.place ? loyalty : 0);
          setBox(label, k, size);
          if (slid && (k === 2 || k === 3)) cost += 10; // it now lies over its own world
          if (box.x < 8 || box.x + box.w > width - 8 || box.y < 44 || box.y + box.h > height - 6) cost += 12;
          for (let m = 0; m < n && cost < bestCost; m++) if (order[m].fits && hits(order[m])) cost += 1000;
          for (let m = 0; m < order.length && cost < bestCost; m++) if (m !== n) cost += covers(order[m]);
          if (cost < bestCost) { bestCost = cost; best = k; bestSize = size; }
        }
      }
      label.held = best === label.place ? label.held + 1 : 0;
      label.place = best;
      label.size = bestSize;
      label.fits = bestCost < 900;
      setBox(label, best, bestSize);
      label.boxX = box.x; label.boxY = box.y; label.boxW = box.w; label.boxH = box.h;
    }
  }

  /** Which moons of the open chat have room for their name. */
  nameMoons(height) {
    this.names.length = 0;
    for (const label of this.items) {
      for (const tag of label.moons) {
        tag.rest = Math.max(0, tag.rest - 1);
        const open = label.subject && tag.solid && tag.x > EDGE && tag.x < right && tag.y > 44 && tag.y < height - 6 && !isCovered(tag, this.items);
        const fits = open && this.placeMoon(tag, SLIM, height) < 5;
        if (tag.near && !fits) tag.rest = REST;
        tag.near = fits && tag.rest === 0;
        if (tag.near) this.names.push(tag);
      }
    }
  }

  /** Finds the side of a moon with the most room. Gives back how bad it is there: 5 or more touches something. */
  placeMoon(tag, size, height) {
    if (tag.stale) this.measureMoon(tag);
    let best = 0, bestCost = Infinity;
    for (let k = 0; k < MOON_PLACES; k++) {
      setBox(tag, k, size);
      let cost = k * 0.5 - (k === tag.place ? 1.6 : 0);
      if (box.x < EDGE || box.x + box.w > right || box.y < 44 || box.y + box.h > height - 6) cost += 40;
      if (slid && k > 1) cost += 10;
      for (const label of this.order) cost += (label.fits && label.strength > 0 && hits(label) ? 20 : 0) + covers(label);
      for (const other of this.names) if (other !== tag && hits(other)) cost += 15;
      if (cost < bestCost) { bestCost = cost; best = k; }
    }
    tag.place = best;
    setBox(tag, best, size);
    tag.boxX = box.x; tag.boxY = box.y; tag.boxW = box.w; tag.boxH = box.h;
    return bestCost;
  }

  moveMoon(tag, label, height) {
    const { button } = tag;
    // A name that is already up stays on its side, or it would jump away from the pointer.
    if (tag.hot && !tag.wasHot && !tag.near) this.placeMoon(tag, FULL, height);
    tag.wasHot = tag.hot;
    const on = tag.hot || tag.near, slim = on ? !tag.hot : tag.slim;
    if (on !== tag.on) { tag.on = on; button.classList.toggle('is-on', on); }
    if (slim !== tag.slim) { tag.slim = slim; button.classList.toggle('is-slim', slim); }
    // Out of the keyboard's way together with its planet, but never from under the pointer or the focus.
    const hidden = !tag.hot && (!label.visible || !tag.solid);
    if (hidden !== tag.hidden) { tag.hidden = hidden; button.classList.toggle('is-hidden', hidden); }
    if (!on) return;
    setBox(tag, tag.place, tag.hot ? FULL : SLIM);
    const x = Math.max(box.w / 2 + EDGE, Math.min(box.x + box.w / 2, right - box.w / 2));
    const y = Math.max(44, Math.min(box.y, height - 6 - box.h));
    if (Math.abs(x - tag.left) <= 0.75 && Math.abs(y - tag.top) <= 0.75) return;
    tag.left = Math.round(x);
    tag.top = Math.round(y);
    button.style.transform = `translate(${tag.left}px, ${tag.top}px) translate(-50%, 0)`;
  }

  move(label, ease, width, height) {
    if (label.shown) {
      setBox(label, label.place, label.size);
      const dx = box.x + box.w / 2 - label.x, dy = box.y - label.y;
      if (label.fresh) { label.dx = dx; label.dy = dy; label.fresh = false; }
      label.dx += (dx - label.dx) * ease;
      label.dy += (dy - label.dy) * ease;
      const x = label.x + label.dx, y = label.y + label.dy;
      // Whole pixels, and only once it has really moved: slow drift must not make the text shiver.
      if (!(Math.abs(x - label.left) <= 0.75 && Math.abs(y - label.top) <= 0.75)) {
        label.left = Math.round(x);
        label.top = Math.round(y);
        label.button.style.transform = `translate(${label.left}px, ${label.top}px) translate(-50%, 0)`;
      }
    }
    const inside = label.x > -60 && label.x < width + 60 && label.y > -60 && label.y < height + 60;
    const opacity = label.shown && inside && (label.fits || label.subject) ? Math.round(label.strength * 50) / 50 : 0;
    if (opacity !== label.opacity) {
      label.opacity = opacity;
      label.button.style.opacity = opacity;
      const visible = opacity > 0.02;
      if (visible !== label.visible) {
        label.visible = visible;
        label.button.classList.toggle('is-hidden', !visible);
      }
    }
    if (label.size !== label.wasSize) {
      label.wasSize = label.size;
      label.button.classList.toggle('is-slim', label.size !== FULL);
      label.button.classList.toggle('is-tiny', label.size === TINY);
    }
    if (label.aside !== label.wasAside) { label.wasAside = label.aside; label.button.classList.toggle('is-aside', label.aside); }
    if (label.hot !== label.wasHot) { label.wasHot = label.hot; label.button.classList.toggle('is-hovered', label.hot); }
    if (label.subject !== label.wasSubject) { label.wasSubject = label.subject; label.button.classList.toggle('is-subject', label.subject); }
  }

  dispose() {
    document.fonts.removeEventListener('loadingdone', this.remeasure);
    this.layer.remove();
    this.items.clear();
    this.order.length = 0;
    this.names.length = 0;
  }
}

function byImportance(a, b) {
  // Beside the window's edge there are fewer places to go, so those choose before the rest.
  return (b.subject - a.subject) || (b.urgent - a.urgent) || (b.tight - a.tight) || a.depth - b.depth;
}

const box = { x: 0, y: 0, w: 0, h: 0 };
const EDGE = 10;
let right = 0; // of the window, less the margin
let slid = false; // did setBox have to push the box inwards?

function setBox(label, place, size) {
  const w = size === FULL ? label.fullWidth : size === SLIM ? label.slimWidth : Math.min(label.slimWidth, TINY_WIDTH);
  const h = size === FULL ? label.fullHeight : label.slimHeight;
  box.w = w;
  box.h = h;
  const { x, y, reach } = label;
  switch (PLACES[place]) {
    case 'above': box.x = x - w / 2; box.y = y - reach - h; break;
    case 'right': box.x = x + reach + 2; box.y = y - h / 2; break;
    case 'left': box.x = x - reach - 2 - w; box.y = y - h / 2; break;
    case 'low': box.x = x - w / 2; box.y = y + reach + 22; break;
    case 'high': box.x = x - w / 2; box.y = y - reach - h - 22; break;
    default: box.x = x - w / 2; box.y = y + reach;
  }
  // Slide in from the window's sides rather than run off them.
  const wanted = box.x;
  if (x > 0 && x < right) box.x = Math.max(EDGE, Math.min(wanted, right - w));
  slid = Math.abs(box.x - wanted) > 4;
}

/** Does the box being tried touch a label that already has its place? */
function hits(other) {
  return box.x < other.boxX + other.boxW + GAP && box.x + box.w + GAP > other.boxX
    && box.y < other.boxY + other.boxH + GAP && box.y + box.h + GAP > other.boxY;
}

/** Covering another world is allowed, but not liked. */
function covers(other) {
  const r = other.reach * 0.72;
  const dx = Math.max(box.x - other.x, 0, other.x - box.x - box.w);
  const dy = Math.max(box.y - other.y, 0, other.y - box.y - box.h);
  return dx * dx + dy * dy < r * r ? (other.urgent ? 14 : 9) : 0;
}
