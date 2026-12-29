// Remembers where the window was and how big, so it opens like that again. No Electron in here, so it can be tested.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const SMALLEST = { width: 900, height: 600 };
const USUAL = { width: 1500, height: 920 };
const IN_SIGHT = 0.9; // the share of a window that has to be on a screen for it to stay exactly where it was
const SETTLED = 500; // ms without a change before it is written down

function shared(a, b) {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return width > 0 && height > 0 ? width * height : 0;
}

const isPlace = (it) => Boolean(it) && ['x', 'y', 'width', 'height'].every((key) => Number.isInteger(it[key])) && it.width > 0 && it.height > 0;
const between = (value, low, high) => Math.max(low, Math.min(value, high));

/** Where to open: `saved` is where the window was, `screens` what each monitor has room for, the main one first. */
export function placeWindow(saved, screens) {
  const was = isPlace(saved) ? saved : null;
  const seen = was ? screens.map((screen) => shared(was, screen)) : [];
  if (seen.reduce((sum, part) => sum + part, 0) >= IN_SIGHT * (was?.width * was?.height)) return { ...was };

  // Its monitor is smaller now, or gone.
  const most = Math.max(0, ...seen);
  const screen = most > 0 ? screens[seen.indexOf(most)] : screens[0];
  const width = Math.min((was ?? USUAL).width, screen.width);
  const height = Math.min((was ?? USUAL).height, screen.height);
  const middle = { x: screen.x + Math.round((screen.width - width) / 2), y: screen.y + Math.round((screen.height - height) / 2) };
  const { x, y } = most > 0 ? was : middle;
  return {
    x: between(x, screen.x, screen.x + screen.width - width),
    y: between(y, screen.y, screen.y + screen.height - height),
    width,
    height,
  };
}

export class WindowState {
  #file;
  #saved = {}; // { bounds, maximised, zoom }

  constructor(file) {
    this.#file = file;
    try {
      const saved = JSON.parse(readFileSync(file, 'utf8'));
      if (saved && typeof saved === 'object') this.#saved = saved;
    } catch {
      // The first time.
    }
  }

  /** Its place when it does not fill the screen. */
  get bounds() {
    return this.#saved.bounds;
  }

  get maximised() {
    return this.#saved.maximised === true;
  }

  /** How large everything is. 1 is the usual size. */
  get zoom() {
    const { zoom } = this.#saved;
    return zoom > 0 ? zoom : 1;
  }

  keep(changes) {
    const next = { ...this.#saved, ...changes };
    if (JSON.stringify(next) === JSON.stringify(this.#saved)) return;
    this.#saved = next;
    try {
      mkdirSync(path.dirname(this.#file), { recursive: true });
      writeFileSync(`${this.#file}.tmp`, JSON.stringify(next));
      renameSync(`${this.#file}.tmp`, this.#file);
    } catch (error) {
      console.error(`Could not save the window's place: ${error.message}`);
    }
  }

  follow(win) {
    let timer = 0;
    const look = () => {
      clearTimeout(timer);
      if (win.isDestroyed() || win.isMinimized() || win.isFullScreen()) return;
      const maximised = win.isMaximized();
      this.keep({ maximised, bounds: maximised ? win.getNormalBounds() : win.getBounds() });
    };
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(look, SETTLED);
    };
    for (const change of ['resize', 'move', 'maximize', 'unmaximize']) win.on(change, soon);
    win.on('close', look);
  }
}
