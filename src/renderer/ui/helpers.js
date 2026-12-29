// What works beside the conversation: a line for each helper and background command, and a closer look at one of them.
import { button, explain, h, icon, setIcon, setText } from './dom.js';
import { codeBlock } from './markdown.js';
import { helperWord, spent } from './words.js';

const STATE_ICON = { working: 'working', done: 'done', error: 'error' };
const LOOK_AGAIN = 2_000; // a command's output does not arrive by itself

const isOn = (helper) => helper.status === 'working';
const timeOf = (helper) => (isOn(helper) ? spent(Date.now() - helper.startedAt) : '');

/** A background command and what it has printed. The end of the output is what matters, so it stays in view. */
function createCommandView() {
  const command = codeBlock('', 'Command');
  const output = codeBlock('', '');
  const text = output.querySelector('code');
  const scroller = output.querySelector('pre');
  const none = h('p', { class: 'soft' });
  const el = h('div', { class: 'helper-command', role: 'region', 'aria-label': 'Command' }, command, output, none);
  let stuck = true;
  const pin = () => stuck && (scroller.scrollTop = scroller.scrollHeight);
  scroller.addEventListener('scroll', () => (stuck = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop < 24), { passive: true });
  new ResizeObserver(pin).observe(scroller);
  return {
    el,
    show(item, helper) {
      setText(command.querySelector('code'), item.detail);
      command.hidden = !item.detail;
      setText(output.querySelector('.code-lang'), isOn(helper) ? 'Output so far' : 'Output');
      setText(text, item.output);
      output.hidden = !item.output;
      none.hidden = Boolean(item.output);
      setText(none, isOn(helper) ? 'It has not printed anything yet.' : 'It did not print anything.');
      pin();
    },
    toLatest() {
      stuck = true;
      pin();
    },
  };
}

/**
 * strip  the lines, for between the conversation and the message box
 * view   what one of them has done, to lay over the conversation. Which one is up to store.helper
 *
 * transcript: a second one from createTranscript(…), for the steps of a helper
 */
export function createHelpers({ store, bridge, transcript, onClosed }) {
  const stopping = new Set(); // helper ids

  async function stop(helper, say) {
    const agentId = store.selected;
    if (stopping.has(helper.id)) return;
    stopping.add(helper.id);
    say('');
    draw();
    try {
      await bridge.stopHelper(agentId, helper.id);
    } catch (reason) {
      stopping.delete(helper.id);
      if (agentId === store.selected) say(`Could not stop "${helper.name}": ${explain(reason, 'something went wrong. Try again.')}`);
      draw();
    }
  }

  const doing = (helper) => (stopping.has(helper.id) && isOn(helper) ? 'Stopping' : helperWord(helper));

  function drawStop(el, helper) {
    el.hidden = !isOn(helper);
    el.setAttribute('aria-disabled', String(stopping.has(helper.id)));
  }

  // --- The lines ---
  const list = h('ul', { class: 'helper-list', 'aria-label': 'Running in the background' });
  const problem = h('p', { class: 'problem', role: 'alert', hidden: true });
  const strip = h('div', { class: 'helpers', hidden: true }, problem, list);
  const rows = new Map(); // helper id -> row

  function complain(text) {
    problem.hidden = text === '';
    problem.textContent = text;
  }

  function createRow(id) {
    let helper;
    const mark = h('span', { class: 'helper-icon' });
    const name = h('span', { class: 'helper-name' });
    const activity = h('span', { class: 'helper-doing' });
    const time = h('span', { class: 'helper-time' });
    const open = button({ class: 'helper-open', onclick: () => store.select(store.selected, id) }, mark, name, activity, time);
    const end = button({ class: 'icon-btn small', onclick: () => stop(helper, complain) }, icon('stop'));
    const tick = () => setText(time, timeOf(helper));
    return {
      el: h('li', { class: 'helper' }, open, end),
      open,
      tick,
      draw(next) {
        helper = next;
        open.dataset.status = helper.status;
        setIcon(mark, STATE_ICON[helper.status]);
        setText(name, helper.name);
        setText(activity, doing(helper));
        open.title = `${helper.name}\nOpen it to see ${helper.kind === 'command' ? 'its output' : 'what it has done'}`;
        end.title = `Stop "${helper.name}"`;
        end.setAttribute('aria-label', end.title);
        drawStop(end, helper);
        tick();
      },
    };
  }

  function drawStrip() {
    const helpers = store.agents.get(store.selected)?.helpers ?? [];
    const held = document.activeElement;
    const hadFocus = list.contains(held);
    for (const [id, row] of rows) {
      if (helpers.some((helper) => helper.id === id)) continue;
      row.el.remove();
      rows.delete(id);
      stopping.delete(id);
    }
    for (const helper of helpers) {
      if (!rows.has(helper.id)) {
        rows.set(helper.id, createRow(helper.id));
        list.append(rows.get(helper.id).el);
      }
      if (!isOn(helper)) stopping.delete(helper.id);
      rows.get(helper.id).draw(helper);
    }
    if (!helpers.length) complain('');
    strip.hidden = !helpers.length || store.helper !== null;
    if (!hadFocus || store.helper !== null || held.checkVisibility()) return;
    // Its Stop button went away, or the whole line did.
    const row = held.isConnected ? held.closest('.helper').querySelector('.helper-open') : rows.values().next().value?.open;
    if (row) row.focus();
    else onClosed();
  }

  // --- One of them ---
  const command = createCommandView();
  const back = button({ class: 'head-link helper-back', title: 'Back to the chat (Esc)', onclick: () => leave() }, icon('back'), h('span', null, 'Back to the chat'));
  const endWord = h('span');
  const end = button({ class: 'btn helper-stop', onclick: () => stop(store.helper, complainHere) }, icon('stop'), endWord);
  const mark = h('span', { class: 'helper-icon' });
  const name = h('h3', { class: 'helper-title' });
  const activity = h('span', { class: 'helper-doing' });
  const time = h('span', { class: 'helper-time' });
  const problemHere = h('p', { class: 'problem', role: 'alert', hidden: true });
  const head = h('div', { class: 'helper-head' }, h('div', { class: 'helper-bar' }, back, end), name, h('p', { class: 'helper-state' }, mark, activity, time), problemHere);
  const view = h('section', { class: 'helper-view', 'aria-label': 'Helper', hidden: true }, head, transcript.el, command.el);
  let shown = null; // the id of the helper on the page
  let again = 0;

  function complainHere(text) {
    problemHere.hidden = text === '';
    problemHere.textContent = text;
  }

  function leave() {
    if (store.helper === null) return false;
    store.select(store.selected);
    return true;
  }

  async function load() {
    const { id, kind } = store.helper;
    const isStill = () => shown === id && store.helper?.id === id;
    const slow = setTimeout(() => isStill() && !store.helperLoaded && transcript.say('Loading what it has done'), 300);
    try {
      await store.loadHelper();
    } catch (reason) {
      // What is already there says more than a second look that went wrong.
      if (isStill() && !store.helperLoaded) {
        transcript.el.hidden = false;
        command.el.hidden = true;
        transcript.say(explain(reason, 'This could not be loaded.'), isOn(store.helper) ? { label: 'Try again', run: load } : null);
      }
    } finally {
      clearTimeout(slow);
    }
    if (kind !== 'command' || !isStill() || !store.helperLoaded || !isOn(store.helper)) return;
    clearTimeout(again);
    again = setTimeout(() => isStill() && load(), LOOK_AGAIN);
  }

  function drawItems() {
    const helper = store.helper;
    if (!helper || !store.helperLoaded) return;
    const [item] = store.helperItems;
    const isCommand = helper.kind === 'command';
    transcript.el.hidden = isCommand;
    command.el.hidden = !isCommand;
    if (isCommand) return void (item && command.show(item, helper));
    transcript.show(store.helperItems);
    if (!item) transcript.say(isOn(helper) ? 'It has not done anything yet.' : 'It did not do anything.');
  }

  function drawView() {
    const helper = store.helper;
    if (helper?.id !== shown) {
      clearTimeout(again);
      const hadFocus = view.contains(document.activeElement);
      const last = shown;
      shown = helper?.id ?? null;
      view.hidden = shown === null;
      view.parentElement?.classList.toggle('covered', shown !== null);
      drawStrip();
      if (shown === null) {
        transcript.show([]);
        if (hadFocus) (rows.get(last)?.open ?? { focus: onClosed }).focus();
        return;
      }
      complainHere('');
      transcript.el.hidden = false;
      command.el.hidden = true;
      command.toLatest();
      transcript.show([]);
      load();
    }
    if (!helper) return;
    head.dataset.status = helper.status;
    setIcon(mark, STATE_ICON[helper.status]);
    setText(name, helper.name);
    name.title = helper.name;
    setText(endWord, helper.kind === 'command' ? 'Stop command' : 'Stop helper'); // the turn has a Stop of its own
    setText(activity, doing(helper));
    setText(time, timeOf(helper));
    if (end === document.activeElement && !isOn(helper)) back.focus();
    drawStop(end, helper);
    transcript.setActivity(isOn(helper) ? helper.activity || 'Working' : null);
    if (helper.kind === 'command') drawItems();
  }

  function draw() {
    drawStrip();
    if (shown !== null) drawView();
  }

  setInterval(() => {
    if (document.hidden) return;
    if (!strip.hidden) for (const row of rows.values()) row.tick();
    if (shown !== null) setText(time, timeOf(store.helper));
  }, 1000);

  store.subscribe((change) => {
    if (change.type === 'select') {
      complain('');
      drawStrip();
    } else if (change.type === 'agent' && (change.id === null || change.id === store.selected)) drawStrip();
    else if (change.type === 'helper') {
      const opened = store.helper !== null && store.helper.id !== shown;
      drawView();
      if (opened) back.focus({ preventScroll: true });
    } else if (change.type === 'helper-items') drawItems();
    else if (change.type === 'helper-item' && store.helperLoaded) {
      if (store.helper.kind === 'command') drawItems();
      else transcript.put(change.item);
    }
  });

  return { strip, view, back: leave };
}
