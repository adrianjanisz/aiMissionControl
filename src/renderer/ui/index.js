// Everything that floats over the scene. The scene and this layer only talk through the store.
import { h, setIcon, setText } from './dom.js';
import { createForm } from './create.js';
import { fileOf, placeWords } from './file-links.js';
import { createHidden } from './hidden.js';
import { createLimits } from './limits.js';
import { linkAddress } from './markdown.js';
import { createModels } from './model.js';
import { createMusic } from './music.js';
import { createPanel } from './panel.js';
import { createQuick } from './quick.js';
import { createRest } from './rest.js';
import { createSignIn } from './signin.js';
import { createSounds } from './sounds.js';
import { createTitlebar } from './titlebar.js';
import { createZoomNote } from './zoom.js';
import { awaitsHelpers } from './words.js';

/** Resolves once the store knows the agent. The reply to create() can arrive before the event does. */
function arrival(store, id) {
  if (store.agents.has(id)) return Promise.resolve(true);
  return new Promise((done) => {
    const stop = store.subscribe(() => store.agents.has(id) && finish(true));
    const timer = setTimeout(() => finish(false), 4000);
    function finish(found) {
      stop();
      clearTimeout(timer);
      done(found);
    }
  });
}

/** Says out loud who needs you and who has finished. */
function createAnnouncer(store) {
  const el = h('div', { class: 'sr', role: 'status', 'aria-live': 'polite' });
  const known = new Map();
  let lines = [];
  let timer = 0;
  const words = { needs: 'needs you', done: 'finished', error: 'stopped with an error' };

  function say(line) {
    lines.push(line);
    timer ||= setTimeout(() => {
      timer = 0;
      const text = lines.join('. ');
      lines = [];
      // The same words twice in a row would not be read again without a difference.
      el.textContent = el.textContent === text ? `${text}.` : text;
    }, 120);
  }

  store.subscribe((change) => {
    if (change.type === 'removed') known.delete(change.id);
    if (change.type !== 'agent') return;
    for (const agent of change.id === null ? store.agents.values() : [store.agents.get(change.id)]) {
      const before = known.get(agent.id);
      known.set(agent.id, agent.status);
      if (agent.status === 'done' && awaitsHelpers(agent)) continue; // it is not over yet
      if (before && before !== agent.status && words[agent.status]) say(`${agent.name} ${words[agent.status]}`);
    }
  });
  return el;
}

/** Shows where a link really goes, with the site itself standing out. For a file: where it is, with its name standing out. */
function createLinkTip(root) {
  const mark = h('span', { class: 'link-tip-icon' });
  const host = h('strong');
  const start = h('span');
  const rest = h('span');
  const el = h('div', { class: 'link-tip', role: 'tooltip', id: 'link-tip', hidden: true }, mark, start, host, rest);

  function siteWords(url) {
    // Whatever stands before an @ is not the site, so it stays as quiet as the rest.
    const extra = url.username || url.password;
    return [extra ? url.href.slice(0, url.href.indexOf('@') + 1) : `${url.protocol}//`, url.host, url.pathname + url.search + url.hash];
  }

  function show(link) {
    const url = linkAddress(link);
    const file = fileOf(link);
    if (!url && !file) return;
    mark.hidden = !file;
    if (file) setIcon(mark, file.folder ? 'folder' : 'file');
    const words = file ? placeWords(file) : siteWords(url);
    [start, host, rest].forEach((part, n) => setText(part, words[n]));
    el.hidden = false;
    link.setAttribute('aria-describedby', 'link-tip');
    const at = link.getClientRects()[0] ?? link.getBoundingClientRect();
    const size = el.getBoundingClientRect();
    const above = at.top - size.height - 6;
    el.style.left = `${Math.max(8, Math.min(at.left, window.innerWidth - size.width - 8))}px`;
    el.style.top = `${above > 44 ? above : at.bottom + 6}px`;
  }
  const hide = () => (el.hidden = true);
  const over = (event) => {
    const link = event.target.closest?.('.link, .file-link');
    if (link) show(link);
    else hide();
  };
  root.addEventListener('pointerover', over);
  root.addEventListener('pointerleave', hide);
  root.addEventListener('focusin', over);
  root.addEventListener('scroll', hide, { capture: true, passive: true });
  return el;
}

export function createUI({ root, store, bridge }) {
  const insetListeners = new Set();
  let inset = 0;

  function setInset(px) {
    if (px === inset) return;
    inset = px;
    root.style.setProperty('--inset', `${px}px`);
    for (const fn of insetListeners) fn(px);
  }

  const models = createModels({ store, bridge });
  const signIn = createSignIn({ store, bridge });

  const form = createForm({
    bridge,
    models,
    async onCreated(agent) {
      form.close({ refocus: false });
      if (await arrival(store, agent.id)) store.select(agent.id);
    },
  });

  const panel = createPanel({
    store,
    bridge,
    models,
    blocked() {
      if (!signIn.isNeeded()) return false;
      signIn.ask('Your message is kept until you have signed in.');
      return true;
    },
    onInset: setInset,
  });

  const hidden = createHidden({ bridge });
  const limits = createLimits({ bridge });
  const quick = createQuick({
    store,
    bridge,
    async onBring(id) {
      await bridge.unhide(id);
      if (!(await arrival(store, id))) throw new Error('it did not come back. Try again.');
    },
    onPick(id) {
      const isOpen = id === store.selected;
      store.select(id);
      if (isOpen) panel.focus();
    },
  });
  const titlebar = createTitlebar({ store, hidden: hidden.el, limits: limits.el, onFind: () => quick.toggle(), onCreate: () => form.open() });
  const music = createMusic({ bridge });
  const sounds = createSounds({ store, onSound: (seconds) => music.player.makeRoom(seconds) });
  const rest = createRest({ root });
  music.el.append(sounds.el, rest.el);
  const empty = h('p', { class: 'empty', hidden: true }, 'No agents yet. Choose New agent to start one.');

  root.classList.add('eh-ui');
  root.append(titlebar.el, music.el, empty, signIn.el, panel.el, form.el, quick.el, createLinkTip(root), createZoomNote({ bridge }), createAnnouncer(store));

  let loaded = false;
  store.subscribe((change) => {
    if (change.type === 'agent') loaded = true;
    if (change.type === 'select' && change.id !== null) form.close({ refocus: false });
    if (change.type !== 'item' && change.type !== 'delta') empty.hidden = !loaded || store.agents.size > 0 || signIn.isNeeded();
  });

  // --- Links ---
  function follow(event) {
    const url = linkAddress(event.target.closest?.('.link') ?? root);
    if (url) bridge.openLink(url.href)?.catch?.(() => {});
  }
  root.addEventListener('click', follow);
  root.addEventListener('keydown', (event) => event.key === 'Enter' && !event.repeat && follow(event));
  // The window's own menu cannot see where these links go, so they ask for one.
  root.addEventListener('contextmenu', (event) => {
    const url = linkAddress(event.target.closest?.('.link') ?? root);
    if (!url) return;
    event.preventDefault();
    const at = { x: event.clientX, y: event.clientY, selected: !getSelection().isCollapsed };
    bridge.linkMenu(url.href, at)?.catch?.(() => {});
  });

  // --- Keys ---
  function step(by) {
    const ids = [...store.agents.keys()];
    if (!ids.length) return;
    const at = ids.indexOf(store.selected);
    store.select(at < 0 ? ids.at(by > 0 ? 0 : -1) : ids[(at + by + ids.length) % ids.length]);
  }

  window.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.isComposing) return;
    const command = event.ctrlKey && !event.altKey && !event.metaKey;
    if (event.key === 'Escape') {
      // An open drop-down closes itself.
      if (root.querySelector('select:open')) return;
      if (quick.close() || hidden.back() || limits.back() || music.back() || form.back() || panel.back()) event.preventDefault();
      else if (store.selected !== null) {
        event.preventDefault();
        store.select(null);
      }
    } else if (command && !event.shiftKey && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      if (!event.repeat) quick.toggle();
    } else if (command && !event.shiftKey && event.key.toLowerCase() === 'n') {
      event.preventDefault();
      quick.close();
      form.open();
    } else if (command && event.key === 'Tab') {
      event.preventDefault();
      if (!form.isOpen && !quick.isOpen) step(event.shiftKey ? -1 : 1);
    } else if (command && !event.shiftKey && event.key.toLowerCase() === 'f' && !form.isOpen && !quick.isOpen && store.selected !== null) {
      event.preventDefault();
      panel.search();
    } else if (event.key === 'F2' && !form.isOpen && !quick.isOpen && store.selected !== null) {
      event.preventDefault();
      panel.rename();
    }
  });

  return {
    openCreate: () => form.open(),
    closeCreate: () => void form.close(),
    onInset(fn) {
      insetListeners.add(fn);
      fn(inset);
      return () => insetListeners.delete(fn);
    },
    onCorner(fn) {
      new ResizeObserver(() => fn(music.el.offsetLeft + music.el.offsetWidth, window.innerHeight - music.el.offsetTop)).observe(music.el);
    },
    onRest: rest.onChange,
  };
}
