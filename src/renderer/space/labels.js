// HTML labels over the scene. Real buttons, so Tab and Enter work. They sit on whole pixels, keep out of each
// other's way, and step back when they are far off, behind the hole, or not the subject.
import { STATUS_WORDS } from './palette.js';

// How much a label says: all of it (name, folder, activity), the name alone, or the name cut short when it is that or no label at all.
const FULL = 0, SLIM = 1, TINY = 2;
const TINY_WIDTH = 128; // as .is-tiny in space.css
const GAP = 6;          // free space kept around every label
const HOLD = 14;        // decisions a label stands by its side for; after that it may drift back to a better one
const SETTLE = 0.11;    // seconds between layout decisions; positions follow every frame
const PLACES = ['below', 'above', 'right', 'left', 'low', 'high'];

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

export class Labels {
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
    this.remeasure = () => { for (const label of this.items) label.stale = true; };
    document.fonts.addEventListener('loadingdone', this.remeasure);
    this.order = []; // reused every pass
    this.since = 0;
    this.coreX = NaN;
    this.coreY = NaN;
  }

  add(agent) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'space-label';
    const name = document.createElement('span');
    name.className = 'space-label-name';
    const mark = document.createElement('i');
    mark.className = 'space-label-mark';
    mark.setAttribute('aria-hidden', 'true');
    const text = document.createElement('span');
    text.className = 'space-label-text';
    name.append(mark, text);
    const activity = document.createElement('span');
    activity.className = 'space-label-activity';
    const folder = document.createElement('span');
    folder.className = 'space-label-folder';
    const where = document.createElement('span');
    where.className = 'space-label-text';
    folder.append(folderIcon(), where);
    button.append(name, folder, activity);
    const label = {
      id: agent.id, button, text, activity, folder, where,
      name: null, doing: null, status: null, cwd: null, withFolder: true,
      x: 0, y: 0, reach: 0, depth: 0, strength: 1, // set by the scene every frame
      shown: false, urgent: false, subject: false, aside: false, tight: false,
      fullWidth: 0, fullHeight: 0, slimWidth: 0, slimHeight: 0, stale: true,
      place: 0, held: 0, size: FULL, fits: true, dx: 0, dy: 0, atX: 0, atY: 0,
      left: NaN, top: NaN, opacity: -1, visible: null, wasSize: null, wasAside: null, wasSubject: null, hot: false, wasHot: false, fresh: true,
    };
    button.addEventListener('click', () => this.onSelect(label.id));
    button.addEventListener('pointerenter', () => this.onHover(label.id));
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
    label.button.remove();
    this.items.delete(label);
  }

  /** x and y are where the hole's label belongs. always: keep it up when there is nothing else to click. */
  update(dt, { width, height, coreX, coreY, coreOn, coreAlways }) {
    right = width - EDGE;
    this.measure();
    this.since += dt;
    if (this.since > SETTLE) {
      this.since = 0;
      this.arrange(width, height);
    }
    const ease = 1 - Math.exp(-dt * 9);
    for (const label of this.items) this.move(label, ease, width, height);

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
