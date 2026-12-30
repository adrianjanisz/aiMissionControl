// Going back to an earlier message: the button on your messages, the question before it happens, and the way back for files.
import { createCounts } from './change.js';
import { button, explain, h, icon, setText } from './dom.js';
import { forgotten, noFiles, several, stillRuns } from './words.js';

// ms. Claude is still writing things down when a chat has just become quiet.
const SOON = 250;
const LATER = 2_500; // on a busy PC that can take longer
const QUIET = ['idle', 'done', 'error'];

const isFree = (agent) => QUIET.includes(agent.status) && !agent.elsewhere && !stillRuns(agent);

/** What is about to happen, and which files go back. onDone gets what was in the message. */
function createQuestion({ bridge, agentId, itemId, onCancel, onDone, onGrown }) {
  const facts = h('div', { class: 'go-back-facts', 'aria-live': 'polite' }, h('p', { class: 'soft' }, 'Checking what changed since then…'));
  const problem = h('p', { class: 'problem', role: 'alert', hidden: true });
  const go = button({ class: 'btn primary', 'aria-disabled': 'true' }, 'Go back');
  const cancel = button({ class: 'btn', onclick: onCancel }, 'Cancel');
  const el = h(
    'div',
    { class: 'go-back', role: 'group', 'aria-labelledby': 'go-back-title', tabindex: -1 },
    h('p', { class: 'go-back-title', id: 'go-back-title' }, 'Go back to here?'),
    facts,
    problem,
    h('div', { class: 'ask-row' }, go, cancel),
  );
  let files = null; // the checkbox, when there is something to undo
  let known = false;
  let running = false;

  function draw(failure = '') {
    setText(go, running ? 'Going back…' : 'Go back');
    // Not `disabled`: that would drop the focus out of the panel.
    go.setAttribute('aria-disabled', String(running || !known));
    go.setAttribute('aria-busy', String(running));
    cancel.disabled = running;
    if (files) files.disabled = running;
    problem.hidden = failure === '';
    setText(problem, failure);
    onGrown();
  }

  function drawFiles({ names, added, removed, missed }) {
    files = h('input', { type: 'checkbox', checked: true });
    const counts = createCounts();
    counts.set(added, removed);
    const label = h('span', { class: 'pick-text' }, h('span', { class: 'pick-label' }, 'Undo the file changes too'), h('span', { class: 'pick-about' }, several(names.length, 'file', 'files'), counts.el));
    // A long list scrolls, and then the keyboard has to reach it.
    const list = h('ul', { class: 'go-back-files', 'aria-label': 'Files that go back', tabindex: names.length > 4 ? 0 : null }, names.map((name) => h('li', { title: name }, name)));
    const left = missed ? ` Neither can ${several(missed, 'file', 'files')} that Claude could not copy.` : '';
    return [
      h('div', { class: 'picks' }, h('label', { class: 'pick' }, files, label), list),
      h('p', { class: 'soft' }, `This also undoes your own changes in them, and removes files Claude made since then. What commands or helpers changed cannot be undone.${left} You can put the files back afterwards.`),
    ];
  }

  function show(it) {
    known = true;
    facts.replaceChildren(h('p', null, forgotten(it)), ...(it.files?.names.length ? drawFiles(it.files) : [h('p', { class: 'soft' }, noFiles(it))]));
    draw();
  }

  go.addEventListener('click', async () => {
    if (running || !known) return;
    running = true;
    draw();
    try {
      onDone(await bridge.goBack(agentId, itemId, { files: files?.checked ?? false }));
    } catch (reason) {
      running = false;
      draw(`Could not go back. ${explain(reason, 'Something went wrong. Try again.')}`);
    }
  });
  bridge.lookBack(agentId, itemId).then(show, (reason) => {
    facts.replaceChildren();
    draw(explain(reason, 'This could not be checked. Try again in a moment.'));
  });

  return {
    el,
    focus: () => el.focus({ preventScroll: true }), // from here Tab leads through it in order
    get isRunning() {
      return running;
    },
  };
}

/** onText(agentId, { text, pictures }) gets the message that was taken back, for the message box. */
export function createGoBack({ store, bridge, onText }) {
  const drawn = new Map(); // item id -> { el, opener }, for your messages on the page
  let places = new Set(); // the ones Claude can go back to
  let fresh = false; // `places` is about the chat as it is now
  let asked = null;
  let timer = 0;
  let asking = null; // { id, view }

  function drawOne(id) {
    const { el, opener } = drawn.get(id);
    opener.hidden = !places.has(id);
    opener.setAttribute('aria-expanded', String(asking?.id === id));
    el.classList.toggle('can-go-back', !opener.hidden);
  }

  function setPlaces(ids) {
    places = new Set(ids);
    if (asking && !places.has(asking.id) && !asking.view.isRunning) close(false);
    for (const id of drawn.keys()) drawOne(id);
  }

  async function ask(id, again) {
    const run = (asked = Symbol('places'));
    const ids = await bridge.places(id).catch(() => []); // then there is just no button
    if (asked !== run) return;
    setPlaces(ids);
    const newest = store.items(id).findLast((item) => item.kind === 'user');
    if (again && newest && !places.has(newest.id)) timer = setTimeout(ask, LATER, id, false);
  }

  /** changed: something was said, so there can be more of them. */
  function look(changed = false) {
    const agent = store.agents.get(store.selected);
    if (changed) fresh = false;
    if (!agent || !isFree(agent)) {
      clearTimeout(timer);
      fresh = false;
      asked = null;
      if (places.size) setPlaces([]);
    } else if (!fresh) {
      fresh = true;
      clearTimeout(timer);
      timer = setTimeout(ask, SOON, agent.id, true);
    }
  }

  function close(refocus = true) {
    if (!asking) return false;
    const { id, view } = asking;
    if (view.isRunning) return true; // it cannot be called off any more
    asking = null;
    view.el.remove();
    if (drawn.has(id)) drawOne(id);
    if (refocus) drawn.get(id)?.opener.focus();
    return true;
  }

  function open(id) {
    if (asking?.id === id) return void close();
    if (asking?.view.isRunning) return;
    close(false);
    const agentId = store.selected;
    const view = createQuestion({
      bridge,
      agentId,
      itemId: id,
      onCancel: () => close(),
      onGrown: () => view?.el.scrollIntoView({ block: 'nearest' }),
      onDone(message) {
        if (asking?.view === view) asking = null;
        view.el.remove();
        onText(agentId, message);
      },
    });
    asking = { id, view };
    drawn.get(id).el.append(view.el);
    drawOne(id);
    view.el.scrollIntoView({ block: 'nearest' });
    view.focus();
  }

  return {
    look,

    /** Another chat is on the page, or this one was read again. */
    reset() {
      drawn.clear();
      places = new Set();
      fresh = false;
      asked = null;
      asking?.view.el.remove();
      asking = null;
      look();
    },

    /** Esc. False when nothing was asked. */
    back: () => close(),

    /** Gives one of your messages its button. */
    dress(el, { id, text }) {
      const words = text.length > 60 ? `${text.slice(0, 60)}…` : text || 'your pictures';
      const opener = button({ class: 'icon-btn small msg-back', 'aria-label': `Go back to here: ${words}`, title: 'Go back to here', onclick: () => open(id) }, icon('undo'));
      el.append(opener);
      drawn.set(id, { el, opener });
      if (asking?.id === id) el.append(asking.view.el);
      drawOne(id);
    },

    /** Gives a notice about files that were changed back the way to have them back. Returns update(item). */
    offer(el) {
      let id;
      const swap = button({ class: 'btn', onclick: run });
      const problem = h('p', { class: 'problem', role: 'alert', hidden: true });
      el.append(swap, problem);
      el.classList.add('undone');

      async function run() {
        if (swap.getAttribute('aria-busy') === 'true') return;
        swap.setAttribute('aria-busy', 'true');
        problem.hidden = true;
        try {
          await bridge.putBack(store.selected, id);
        } catch (reason) {
          problem.hidden = false;
          setText(problem, explain(reason, 'That did not work. Try again.'));
        }
        swap.setAttribute('aria-busy', 'false');
      }

      return (item) => {
        id = item.id;
        swap.hidden = !item.copies;
        setText(swap, item.back ? 'Undo again' : 'Put the files back');
      };
    },
  };
}
