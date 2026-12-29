// Larger or smaller text and controls. The browser's own zoom does it, so the page simply gets fewer, larger pixels,
// and the 3D scene keeps drawing every pixel of the screen. No Electron in here, so it can be tested.

export const STEPS = [0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
/** The smallest page on which everything can still be reached, see ui/tight.css. */
const ROOM = { width: 600, height: 400 };
const WHEEL_PAUSE = 60; // ms. A fast spin of the wheel should not run from one end to the other

/** The largest step that leaves the page enough room in a window of this size. */
export function mostZoom({ width, height }) {
  const most = Math.min(width / ROOM.width, height / ROOM.height);
  return STEPS.findLast((step) => step <= most + 0.001) ?? STEPS[0];
}

export function stepZoom(from, way) {
  if (way === 'reset') return 1;
  if (way === 'in') return STEPS.find((step) => step > from + 0.001) ?? STEPS.at(-1);
  return STEPS.findLast((step) => step < from - 0.001) ?? STEPS[0];
}

/** What a key press asks for: 'in', 'out', 'reset' or null. `key` is what the user's own keyboard layout makes of it. */
export function zoomKey({ type, key, code, control, alt, meta }) {
  if (type !== 'keyDown' || !control || alt || meta) return null;
  if (key === '+' || key === '=') return 'in';
  if (key === '-' || key === '_') return 'out';
  // On some layouts 0 needs Shift. The key on the number pad only means 0 while Num Lock is on.
  if (key === '0' || code === 'Digit0') return 'reset';
  return null;
}

/** `state.zoom` is what the user wants. A small window gets less than that until it is made larger again. */
export function followZoom(win, { state, overlay, tell }) {
  const contents = win.webContents;
  let now = 0;
  let wheeled = 0;

  function fit() {
    if (win.isDestroyed() || win.isMinimized()) return;
    const [width, height] = win.getContentSize();
    const next = Math.max(STEPS[0], Math.min(state.zoom, mostZoom({ width, height })));
    if (next === now) return;
    now = next;
    contents.setZoomFactor(now);
    win.setTitleBarOverlay({ ...overlay, height: Math.round(overlay.height * now) });
  }

  function change(way) {
    const next = stepZoom(now, way);
    state.keep({ zoom: way === 'in' ? Math.max(next, state.zoom) : next });
    fit();
    tell({ type: 'zoom', percent: Math.round(now * 100), full: now < state.zoom });
  }

  win.on('resize', fit);
  contents.on('dom-ready', () => {
    now = 0;
    fit();
  });
  contents.on('before-input-event', (event, input) => {
    const way = zoomKey(input);
    if (!way) return;
    event.preventDefault();
    change(way);
  });
  // Ctrl and the wheel. Not over the map, which takes the wheel for itself.
  contents.on('zoom-changed', (_event, way) => {
    if (performance.now() - wheeled < WHEEL_PAUSE) return;
    wheeled = performance.now();
    change(way);
  });
}
