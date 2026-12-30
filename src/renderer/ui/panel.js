// The chat panel: header, conversation, whatever the agent is waiting for, and the message box.
import { createComposer } from './composer.js';
import { createDeletion } from './deletion.js';
import { button, explain, h, icon, setIcon, setText } from './dom.js';
import { createFileLinks, openFiles } from './file-links.js';
import { createGoBack } from './goback.js';
import { createHelpers } from './helpers.js';
import { createMemory } from './memory.js';
import { createModelPicker } from './model.js';
import { createPictures, createViewer } from './pictures.js';
import { createRequest } from './request.js';
import { createSearch } from './search.js';
import { createTranscript } from './transcript.js';
import { MODES, baseName, lastUsed, statusWord, stillRuns, ticking } from './words.js';

const MIN_WIDTH = 360;
const START_WIDTH = 460;
const WIDTH_KEY = 'mission-control.panel-width';

function savedWidth() {
  const width = Number(localStorage.getItem(WIDTH_KEY));
  return width >= MIN_WIDTH ? width : START_WIDTH;
}

export function createPanel({ store, bridge, models, blocked, onInset }) {
  // --- Header ---
  const name = button({ class: 'head-name', title: 'Rename (F2)' });
  const nameInput = h('input', { class: 'field head-rename', type: 'text', maxlength: 80, 'aria-label': 'Name', hidden: true });
  const statusIcon = h('span', { class: 'head-status-icon' });
  const statusName = h('span', { class: 'head-status-word' });
  const activity = h('span', { class: 'head-activity' });
  const time = h('span', { class: 'head-time' });
  const status = h('p', { class: 'head-status' }, statusIcon, statusName, time, activity);
  const folderName = h('span');
  const folder = button({ class: 'head-link' }, icon('folder'), folderName);
  const claudeWord = h('span');
  const claude = button({ class: 'head-link fixed' }, icon('out'), claudeWord);
  const more = button({ class: 'icon-btn', 'aria-label': 'More', title: 'More', 'aria-expanded': 'false' }, icon('more'));
  const close = button({ class: 'icon-btn', 'aria-label': 'Back to the map', title: 'Back to the map (Esc)' }, icon('close'));
  const problem = h('p', { class: 'problem', role: 'alert', hidden: true });
  const menu = h('div', { class: 'menu', hidden: true });
  const header = h(
    'header',
    { class: 'head' },
    h('div', { class: 'head-top' }, h('h2', null, name), nameInput, more, close),
    status,
    h('div', { class: 'head-links' }, folder, claude),
    problem,
    menu,
  );

  // --- Body ---
  const viewer = createViewer();
  const links = () => createFileLinks({ bridge, owner: () => current });
  const goBack = createGoBack({ store, bridge, onText: (id, message) => composer.takeBack(id, message) });
  const transcript = createTranscript(createPictures({ viewer, owner: () => current, items: () => store.items(current) }), {
    links: links(),
    loadOlder: () => store.loadOlder(current),
    onDraw: (redrawn) => search.drawn(redrawn),
    goBack,
  });
  const search = createSearch({ store, transcript, onClose: () => composer.input.focus({ preventScroll: true }) });
  const asks = h('div', { class: 'asks', hidden: true });
  const composer = createComposer({
    bridge,
    viewer,
    blocked,
    onSend(id, text, pictures, files) {
      if (id === current) {
        helpers.back();
        transcript.toLatest();
      }
      return bridge.send(id, text, pictures, files);
    },
    onStop: (id) => bridge.interrupt(id),
    // Claude takes a moment to start, so that happens while you write. When it fails, sending says why.
    onWrite: (id) => bridge.prepare(id).catch(() => {}),
  });
  const helpers = createHelpers({
    store,
    bridge,
    transcript: createTranscript(createPictures({ viewer, owner: () => current, items: () => store.helperItems }), { links: links() }),
    onClosed: () => composer.input.focus({ preventScroll: true }),
  });
  transcript.el.append(helpers.view);
  openFiles(transcript.el, { bridge, attempt });
  // What the next reply runs with, next to where it is asked for.
  const mode = h('select', { class: 'select quiet', 'aria-label': 'Permissions' }, MODES.map((entry) => h('option', { value: entry.value, title: entry.about }, entry.label)));
  const picker = createModelPicker({
    models,
    look: 'quiet',
    onModel: (value) => attempt('Could not change the model', (id) => bridge.setModel(id, value), complainBelow),
    onEffort: (value) => attempt('Could not change the effort', (id) => bridge.setEffort(id, value), complainBelow),
  });
  const toolProblem = h('p', { class: 'problem', role: 'alert', hidden: true });
  const memory = createMemory();
  const tools = h('div', { class: 'tools' }, toolProblem, mode, h('div', { class: 'tools-end' }, memory.el, picker.el));
  const edge = h('div', {
    class: 'panel-edge',
    role: 'separator',
    tabindex: 0,
    'aria-orientation': 'vertical',
    'aria-label': 'Panel width',
    title: 'Drag to resize',
  });
  const el = h('aside', { class: 'panel', 'aria-label': 'Agent' }, edge, header, search.el, transcript.el, asks, helpers.strip, composer.el, tools, viewer.el);
  composer.takeDrops(el);

  let current = null;
  let returnTo = null;
  let wanted = savedWidth();
  let width = 0;
  let request = null; // the one on the page
  let answered = false; // the last one was answered from here, so the focus is ours to place
  const requests = new Map(); // pending id -> { agentId, view }, so half-filled answers survive a switch
  const marking = new Set();
  const deletions = new Map(); // agent id -> the view of a deletion that is running
  const opening = new Set(); // agents on their way to the Claude app
  const missed = new Map(); // agent id -> why a deletion failed while another agent was on screen

  let deletion = null; // the view in the menu, while it asks

  const agent = () => store.agents.get(current);
  const isRunning = (it) => it.status === 'working' || it.status === 'needs';

  function complain(text) {
    problem.hidden = text === '';
    problem.textContent = text;
  }

  function complainBelow(text) {
    toolProblem.hidden = text === '';
    toolProblem.textContent = text;
  }

  /** Runs a call for the agent on screen and shows what went wrong, if it is still on screen. */
  async function attempt(what, call, say = complain) {
    const id = current;
    say('');
    try {
      await call(id);
      return true;
    } catch (reason) {
      if (id === current) say(`${what}: ${explain(reason, 'something went wrong.')}`);
      return false;
    }
  }

  // --- Width ---
  function applyWidth() {
    const most = Math.max(MIN_WIDTH, Math.floor(window.innerWidth * 0.6));
    width = Math.min(window.innerWidth, Math.max(MIN_WIDTH, Math.min(wanted, most)));
    el.style.width = `${width}px`;
    edge.setAttribute('aria-valuemin', MIN_WIDTH);
    edge.setAttribute('aria-valuemax', most);
    edge.setAttribute('aria-valuenow', width);
    onInset(current === null ? 0 : width);
  }

  function resizeTo(next) {
    wanted = next;
    applyWidth();
    wanted = width;
    localStorage.setItem(WIDTH_KEY, String(width));
  }

  edge.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    edge.setPointerCapture(event.pointerId);
    edge.classList.add('dragging');
    const offset = event.clientX - (window.innerWidth - width);
    let frame = 0;
    let x = event.clientX;
    const move = (next) => {
      x = next.clientX;
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        resizeTo(window.innerWidth - (x - offset));
      });
    };
    const end = () => {
      edge.classList.remove('dragging');
      edge.removeEventListener('pointermove', move);
    };
    edge.addEventListener('pointermove', move);
    edge.addEventListener('lostpointercapture', end, { once: true });
  });
  edge.addEventListener('dblclick', () => resizeTo(START_WIDTH));
  edge.addEventListener('keydown', (event) => {
    const step = { ArrowLeft: 24, ArrowRight: -24 }[event.key];
    if (!step) return;
    event.preventDefault();
    resizeTo(width + step);
  });
  window.addEventListener('resize', applyWidth);

  // --- Name ---
  function startRename() {
    closeMenu(false);
    nameInput.value = agent().name;
    name.hidden = true;
    nameInput.hidden = false;
    nameInput.focus();
    nameInput.select();
  }

  function endRename(save) {
    if (nameInput.hidden) return;
    const next = nameInput.value.trim();
    const hadFocus = document.activeElement === nameInput;
    nameInput.hidden = true;
    name.hidden = false;
    if (hadFocus) name.focus();
    if (!save || !next || !agent() || next === agent().name) return;
    setText(name, next);
    attempt('Could not rename it', (id) => bridge.rename(id, next)).then((ok) => ok || drawHeader());
  }

  name.addEventListener('click', startRename);
  nameInput.addEventListener('blur', () => endRename(true));
  nameInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      endRename(true);
    }
  });

  // --- Menu ---
  function openMenu() {
    const rename = button({ class: 'menu-item', onclick: startRename }, 'Rename', h('span', { class: 'key' }, 'F2'));
    const remove = button({ class: 'menu-item danger', onclick: confirmDelete }, 'Delete chat');
    const hide = button({ class: 'menu-item', title: 'The chat itself stays. You can bring it back from the title bar.', onclick: hideIt }, 'Hide from map');
    const find = button({ class: 'menu-item', onclick: startSearch }, 'Search in chat', h('span', { class: 'key' }, 'Ctrl+F'));
    menu.replaceChildren(find, rename, hide, remove);
    menu.hidden = false;
    more.setAttribute('aria-expanded', 'true');
    if (deletions.has(current)) confirmDelete();
    else find.focus();
  }

  function startSearch() {
    closeMenu(false);
    helpers.back(); // it is the conversation that is searched
    search.open(current);
  }

  function hideIt() {
    closeMenu();
    attempt('Could not hide it', (id) => bridge.hide(id));
  }

  function confirmDelete() {
    const id = current;
    deletion = deletions.get(id);
    if (!deletion) {
      const view = createDeletion({
        bridge,
        id,
        onKeep: () => closeMenu(),
        onStart: () => deletions.set(id, view),
        onFailed(text) {
          deletions.delete(id);
          if (menu.contains(view.el) && !menu.hidden) return;
          if (id === current) complain(text);
          else missed.set(id, text);
        },
      });
      deletion = view;
    }
    deletion.setBusy(isRunning(agent()) || stillRuns(agent()));
    menu.replaceChildren(deletion.el);
    deletion.focus();
  }

  function closeMenu(refocus = true) {
    if (menu.hidden) return false;
    menu.hidden = true;
    menu.replaceChildren();
    deletion = null;
    more.setAttribute('aria-expanded', 'false');
    if (refocus) more.focus();
    return true;
  }

  more.addEventListener('click', () => (menu.hidden ? openMenu() : closeMenu()));
  document.addEventListener('pointerdown', (event) => {
    if (!menu.hidden && !menu.contains(event.target) && !more.contains(event.target)) closeMenu(false);
  });

  close.addEventListener('click', () => store.select(null));
  folder.addEventListener('click', () => attempt('Could not open the folder', (id) => bridge.openFolder(id)));
  claude.addEventListener('click', async () => {
    const id = current;
    if (opening.has(id)) return;
    opening.add(id);
    drawHeader();
    await attempt('Could not open it in Claude', () => bridge.openInClaude(id));
    opening.delete(id);
    if (id === current) drawHeader();
  });
  mode.addEventListener('change', async () => {
    const ok = await attempt('Could not change permissions', (id) => bridge.setMode(id, mode.value), complainBelow);
    if (!ok) drawHeader();
  });

  // --- Drawing ---
  function drawTime() {
    const it = agent();
    setText(time, it?.busySince ? ticking(Date.now() - it.busySince) : '');
  }

  let clock = 0;
  /** Runs only while there is a time to show. */
  function keepTime() {
    drawTime();
    const runs = Boolean(agent()?.busySince);
    if (runs === (clock !== 0)) return;
    clearInterval(clock);
    clock = runs
      ? setInterval(() => {
          drawTime();
          transcript.tick();
        }, 1000)
      : 0;
  }

  function drawHeader() {
    const it = agent();
    if (!it) return;
    setText(name, it.name || 'Unnamed agent');
    status.dataset.status = it.status;
    setIcon(statusIcon, it.status);
    setText(statusName, statusWord(it));
    drawActivity();
    setText(folderName, baseName(it.cwd));
    folder.title = `Open ${it.cwd}`;
    claude.hidden = !it.canOpen; // there is no chat before the first message
    claude.title = 'Go on with this chat in the Claude app';
    claude.setAttribute('aria-busy', String(opening.has(it.id)));
    setText(claudeWord, opening.has(it.id) ? 'Opening…' : 'Open in Claude');
    if (mode.value !== it.mode) mode.value = it.mode;
    mode.title = MODES.find((entry) => entry.value === it.mode)?.about ?? '';
    picker.set({ model: it.model ?? '', effort: it.effort, busy: isRunning(it) });
    deletion?.setBusy(isRunning(it) || stillRuns(it));
    composer.setStatus(it.status, it.elsewhere);
    memory.set(it.memory);
    keepTime();
    transcript.setActivity(it.status === 'working' ? it.activity || 'Working' : null, it.activitySince);
  }

  /** What it is doing, or when it was last used. */
  function drawActivity() {
    const it = agent();
    if (!it) return;
    const quiet = it.status === 'idle' && !it.activity && it.usedAt > 0;
    if (quiet) setText(activity, lastUsed(it.usedAt, Date.now()));
    else setText(activity, it.activity.toLowerCase() === statusWord(it).toLowerCase() ? '' : it.activity);
    activity.title = quiet ? new Date(it.usedAt).toLocaleString([], { dateStyle: 'full', timeStyle: 'short' }) : it.activity;
  }

  function drawRequest() {
    const it = agent();
    const pending = it?.pending ?? null;
    const known = pending && requests.get(pending.id);
    if (pending && known && known.view === request) {
      request.setCount(it.pendingCount);
      return;
    }
    if (!pending && !request) return;

    const hadFocus = asks.contains(document.activeElement) || answered;
    answered = false;
    for (const [id, entry] of requests) if (entry.agentId === current && id !== pending?.id) requests.delete(id);
    if (!pending) {
      request = null;
      asks.hidden = true;
      asks.replaceChildren();
      if (hadFocus) composer.input.focus({ preventScroll: true });
      return;
    }

    let entry = known;
    if (!entry) {
      const agentId = current;
      const view = createRequest({
        pending,
        respond: async (response) => {
          answered = true;
          try {
            await bridge.respond(agentId, pending.id, response);
          } catch (reason) {
            answered = false;
            throw reason;
          }
        },
      });
      requests.set(pending.id, (entry = { agentId, view }));
    }
    request = entry.view;
    request.setCount(it.pendingCount);
    asks.replaceChildren(request.el);
    asks.hidden = false;
    request.shown();
    // Never take the keyboard from someone who is writing.
    if (!composer.isBusy() && (hadFocus || request.careful)) request.focus();
  }

  function seen(force) {
    const it = agent();
    if (it?.status !== 'done' || marking.has(it.id) || !(force || document.hasFocus())) return;
    marking.add(it.id);
    // Not worth a message: it only means the "done" mark stays a little longer.
    bridge
      .markSeen(it.id)
      .catch(() => {})
      .finally(() => marking.delete(it.id));
  }

  async function load(id) {
    goBack.reset();
    if (store.isLoaded(id)) {
      transcript.show(store.items(id), { more: store.hasOlder(id) });
      sayIfEmpty();
      return;
    }
    transcript.show([]);
    const slow = setTimeout(() => id === current && !store.isLoaded(id) && transcript.say('Loading the conversation'), 300);
    try {
      await store.loadTranscript(id);
    } catch {
      if (id === current) transcript.say('This conversation could not be loaded.', { label: 'Try again', run: () => load(id) });
    } finally {
      clearTimeout(slow);
    }
  }

  function sayIfEmpty() {
    if (store.items(current).length === 0) transcript.say('Nothing here yet. Write below to give it something to do.');
  }

  function open(id) {
    search.close(false);
    const wasOpen = current !== null;
    if (!wasOpen) returnTo = document.activeElement;
    endRename(false);
    closeMenu(false);
    picker.close(false);
    viewer.close();
    complainBelow('');
    complain(missed.get(id) ?? '');
    missed.delete(id);
    current = id;
    request = null;
    answered = false;
    asks.hidden = true;
    asks.replaceChildren();
    composer.setAgent(id);
    drawHeader();
    el.classList.add('open');
    applyWidth();
    load(id);
    drawRequest();
    focus();
    seen(true);
  }

  /** The keyboard goes to what waits for an answer, or else to the message box. */
  function focus() {
    if (request) request.focus();
    else composer.input.focus({ preventScroll: true });
  }

  function shut() {
    if (current === null) return;
    const hadFocus = el.contains(document.activeElement) || document.activeElement === document.body;
    search.close(false);
    endRename(false);
    closeMenu(false);
    picker.close(false);
    viewer.close();
    current = null;
    request = null;
    keepTime();
    el.classList.remove('open');
    onInset(0);
    if (!hadFocus) return;
    const visible = returnTo?.isConnected && returnTo !== document.body && returnTo.checkVisibility();
    if (visible) returnTo.focus({ preventScroll: true });
    else document.activeElement?.blur();
  }

  store.subscribe((change) => {
    if (change.type === 'select') {
      if (change.id === null) shut();
      else open(change.id);
      return;
    }
    if (change.type === 'removed') {
      composer.forget(change.id);
      deletions.delete(change.id);
      missed.delete(change.id);
      for (const [id, entry] of requests) if (entry.agentId === change.id) requests.delete(id);
      return;
    }
    if (current === null || (change.id !== current && change.id !== null)) return;
    if (change.type === 'agent') {
      drawHeader();
      drawRequest();
      goBack.look();
      seen(false);
    } else if (change.type === 'helper') {
      if (store.helper) search.close(false); // its steps lie over the conversation
    } else if (change.type === 'items') {
      goBack.reset();
      transcript.show(store.items(current), { more: store.hasOlder(current) });
      sayIfEmpty();
      search.reloaded();
    } else if (change.type === 'older') {
      transcript.prepend(change.items, { more: store.hasOlder(current) });
      search.grown();
    } else if ((change.type === 'item' || change.type === 'delta') && store.isLoaded(current)) {
      transcript.put(change.item);
      if (change.type === 'item') goBack.look(true);
    }
  });
  window.addEventListener('focus', () => seen(false));
  setInterval(drawActivity, 60_000);

  applyWidth();
  return {
    el,
    focus,
    rename: () => current !== null && startRename(),
    search: () => current !== null && startSearch(),
    /** One step back inside the panel. False when there is nothing left to close but the panel itself. */
    back() {
      if (picker.close() || closeMenu() || goBack.back()) return true;
      if (!nameInput.hidden) {
        endRename(false);
        return true;
      }
      return search.close() || helpers.back();
    },
  };
}
