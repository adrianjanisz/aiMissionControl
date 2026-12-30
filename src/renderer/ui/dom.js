// Small helpers for building the interface. Text always goes in as text, never as HTML.
const SVG = 'http://www.w3.org/2000/svg';

/** h('button', { class: 'x', onclick: fn }, 'Label', child) */
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else el.setAttribute(key === 'class' ? 'class' : key, value === true ? '' : value);
  }
  el.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
  return el;
}

export function button(props, ...children) {
  return h('button', { type: 'button', ...props }, ...children);
}

/** Writes only when the text really changed, so frequent updates cost nothing. */
export function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}

// Drawn on a 16 unit grid. 'dot' shapes are filled, everything else is a line.
const ICONS = {
  plus: [['path', { d: 'M8 3v10M3 8h10' }]],
  close: [['path', { d: 'M4 4l8 8M12 4l-8 8' }]],
  more: [
    ['circle', { cx: 3.5, cy: 8, r: 1.2, class: 'dot' }],
    ['circle', { cx: 8, cy: 8, r: 1.2, class: 'dot' }],
    ['circle', { cx: 12.5, cy: 8, r: 1.2, class: 'dot' }],
  ],
  folder: [['path', { d: 'M2 12.5v-9h4.2l1.6 2H14v7z' }]],
  search: [
    ['circle', { cx: 7, cy: 7, r: 4.3 }],
    ['path', { d: 'M10.2 10.2l3.4 3.4' }],
  ],
  out: [
    ['path', { d: 'M6.5 3H3v10h10V9.5' }],
    ['path', { d: 'M9.5 2.5h4v4M13.2 2.8L7.5 8.5' }],
  ],
  back: [['path', { d: 'M13 8H3M7 4L3 8l4 4' }]],
  undo: [['path', { d: 'M6 2.8L2.8 6 6 9.2M3 6h6.4a3.6 3.6 0 0 1 0 7.2H6.8' }]],
  chevron: [['path', { d: 'M6 4l4 4-4 4' }]],
  down: [['path', { d: 'M8 3v10M4 9l4 4 4-4' }]],
  send: [['path', { d: 'M8 13V3M4 7l4-4 4 4' }]],
  stop: [['rect', { x: 4, y: 4, width: 8, height: 8, rx: 1, class: 'dot' }]],
  slash: [
    ['rect', { x: 2.5, y: 2.5, width: 11, height: 11, rx: 2.5 }],
    ['path', { d: 'M9.5 5.2l-3 5.6' }],
  ],
  sound: [
    ['path', { d: 'M2.5 6.2v3.6h2.3L8 12.6V3.4L4.8 6.2z' }],
    ['path', { d: 'M10.4 6a2.9 2.9 0 0 1 0 4M12.3 4a5.7 5.7 0 0 1 0 8' }],
  ],
  muted: [
    ['path', { d: 'M2.5 6.2v3.6h2.3L8 12.6V3.4L4.8 6.2z' }],
    ['path', { d: 'M10.6 6.2l3.6 3.6M14.2 6.2l-3.6 3.6' }],
  ],
  bell: [
    ['path', { d: 'M8 2.3a3.9 3.9 0 0 0-3.9 3.9c0 2.9-1.3 3.9-1.3 5h10.4c0-1.1-1.3-2.1-1.3-5A3.9 3.9 0 0 0 8 2.3z' }],
    ['path', { d: 'M6.6 13.3a1.5 1.5 0 0 0 2.8 0' }],
  ],
  silent: [
    ['path', { d: 'M5.2 3.5A3.9 3.9 0 0 1 11.9 6.2c0 1.5.3 2.5.7 3.2M10.9 11.2H2.8c0-1.1 1.3-2.1 1.3-5v-.4' }],
    ['path', { d: 'M6.6 13.3a1.5 1.5 0 0 0 2.8 0M2.3 2.3l11.4 11.4' }],
  ],
  moon: [['path', { d: 'M13.2 9.9A5.7 5.7 0 1 1 6.1 2.8a4.6 4.6 0 0 0 7.1 7.1z' }]],
  asleep: [
    ['path', { d: 'M13.2 9.9A5.7 5.7 0 1 1 6.1 2.8a4.6 4.6 0 0 0 7.1 7.1z' }],
    ['path', { d: 'M13.2 9.9A5.7 5.7 0 1 1 6.1 2.8a4.6 4.6 0 0 0 7.1 7.1z', class: 'dot' }],
  ],
  note: [
    ['path', { d: 'M6.2 11.8V3.6l6.6-1.4v8' }],
    ['circle', { cx: 4.5, cy: 11.8, r: 1.7 }],
    ['circle', { cx: 11.1, cy: 10.2, r: 1.7 }],
  ],
  picture: [
    ['rect', { x: 2.2, y: 3, width: 11.6, height: 10, rx: 1.6 }],
    ['circle', { cx: 5.6, cy: 6.2, r: 1.1, class: 'dot' }],
    ['path', { d: 'M2.6 11.8l3.3-3.1 2.3 2 2.6-2.9 2.8 2.9' }],
  ],
  clip: [['path', { d: 'M12.9 7.3l-5.2 5.2a3 3 0 0 1-4.3-4.3l5.6-5.6a2 2 0 0 1 2.9 2.9l-5.5 5.4a1 1 0 0 1-1.4-1.4l4.9-4.9' }]],
  file: [['path', { d: 'M9.2 2H3.8v12h8.4V5zM9.2 2v3h3' }]],
  paper: [['path', { d: 'M9.2 2H3.8v12h8.4V5zM9.2 2v3h3M6 8.2h4M6 10.8h4' }]],
  sheet: [
    ['rect', { x: 2.5, y: 3, width: 11, height: 10, rx: 1.4 }],
    ['path', { d: 'M2.5 6.4h11M2.5 9.7h11M6.4 6.4V13' }],
  ],
  code: [['path', { d: 'M5.4 4.6L2 8l3.4 3.4M10.6 4.6L14 8l-3.4 3.4M9 3.4L7 12.6' }]],
  zip: [
    ['rect', { x: 2.5, y: 2.8, width: 11, height: 3.2, rx: 0.8 }],
    ['path', { d: 'M3.4 6v7h9.2V6M6.6 8.6h2.8' }],
  ],
  film: [
    ['rect', { x: 2.2, y: 3.4, width: 11.6, height: 9.2, rx: 1.6 }],
    ['path', { d: 'M6.8 6l3.2 2-3.2 2z' }],
  ],
  tick: [['path', { d: 'M3.5 8.5l3 3 6-7' }]],
  box: [['rect', { x: 3, y: 3, width: 10, height: 10, rx: 2 }]],
  boxed: [
    ['rect', { x: 3, y: 3, width: 10, height: 10, rx: 2 }],
    ['path', { d: 'M5.5 8.2l1.8 1.8 3.2-3.8' }],
  ],
  // The app's mark: light bent into a ring, and the disk crossing in front of it.
  mark: [
    ['circle', { cx: 8, cy: 7.6, r: 4.9 }],
    ['path', { d: 'M.6 8.9C4 10.9 12 10.9 15.4 8.9 12 9.6 4 9.6.6 8.9z', class: 'dot' }],
  ],
  // One shape per status, so none of them depends on colour.
  idle: [['circle', { cx: 8, cy: 8, r: 4.5 }]],
  working: [
    ['path', { d: 'M8 2.8A5.2 5.2 0 1 1 2.8 8' }],
    ['circle', { cx: 4.3, cy: 4.3, r: 1.5, class: 'dot' }],
  ],
  needs: [
    ['circle', { cx: 8, cy: 8, r: 5.8 }],
    ['path', { d: 'M8 4.9v3.6' }],
    ['circle', { cx: 8, cy: 11, r: 0.9, class: 'dot' }],
  ],
  done: [['path', { d: 'M3 8.5l3.4 3.4L13 4.6' }]],
  error: [
    ['path', { d: 'M8 2.6l6 10.8H2z' }],
    ['path', { d: 'M8 6.8v2.8' }],
    ['circle', { cx: 8, cy: 11.4, r: 0.7, class: 'dot' }],
  ],
};

export function icon(name, extra = '') {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', `icon icon-${name} ${extra}`.trim());
  for (const [tag, attrs] of ICONS[name]) {
    const shape = document.createElementNS(SVG, tag);
    for (const [key, value] of Object.entries(attrs)) shape.setAttribute(key, value);
    svg.append(shape);
  }
  return svg;
}

/** Swaps the icon inside a holder only when it changes, so a running animation is not restarted. */
export function setIcon(holder, name) {
  if (holder.dataset.icon === name) return;
  holder.dataset.icon = name;
  holder.replaceChildren(icon(name));
}

/** A sentence for a failed call, without the wrapper Electron puts around it. */
export function explain(error, fallback) {
  const text = String(error?.message ?? error ?? '')
    .replace(/^Error invoking remote method '[^']*':\s*/, '')
    .replace(/^(?:\w*Error:\s*)+/, '')
    .trim();
  return text || fallback;
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // The clipboard API can be refused while the window is not focused.
    const holder = h('textarea', { class: 'offscreen', 'aria-hidden': 'true' });
    holder.value = text;
    document.body.append(holder);
    const before = document.activeElement;
    holder.select();
    const ok = document.execCommand('copy');
    holder.remove();
    before?.focus?.({ preventScroll: true });
    return ok;
  }
}

/** A button that copies what read() gives, and says so for a moment. */
export function copyButton(props, read) {
  const el = button(props, 'Copy');
  let timer = 0;
  el.addEventListener('click', async () => {
    el.textContent = (await copyText(read())) ? 'Copied' : 'Could not copy';
    clearTimeout(timer);
    timer = setTimeout(() => (el.textContent = 'Copy'), 1600);
  });
  return el;
}
