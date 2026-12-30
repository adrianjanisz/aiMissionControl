// The conversation. Only the newest part is on the page at first; older parts are added as you scroll up.
import { button, copyButton, h, icon, setText } from './dom.js';
import { createSentFiles } from './files.js';
import { createMarkdown } from './markdown.js';
import { createTop } from './older.js';
import { createToolRun } from './toolrun.js';
import { ticking } from './words.js';

const CHUNK = 50;
const TRIM_AT = 200;
const LONG = 10_000; // ms. How long something takes before it is worth saying

function createUserMessage(block, pictures, { links, goBack }) {
  const text = h('div', { class: 'msg-user-text' });
  const shown = pictures.createShown({ one: [280, 210], few: [160, 96], crowd: [110, 64] });
  const files = createSentFiles();
  const [first] = block.items.values();
  const { by } = first; // only when it was not you
  const el = h('div', { class: 'msg-user' }, h('span', { class: by ? 'msg-by' : 'sr' }, by ? `${by} asked` : 'You:'), shown.el, files.el, text);
  const update = () => {
    const [item] = block.items.values();
    shown.update(item);
    files.update(item);
    links?.find(item, files.places());
    text.hidden = item.text === '';
    setText(text, item.text);
    if (item.at) text.title = new Date(item.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  };
  update();
  goBack?.dress(el, first);
  return { el, update, parts: () => [...files.names(), text] };
}

function createReply(block, pictures, { links }) {
  const body = createMarkdown();
  const copy = copyButton({ class: 'code-copy msg-copy', title: 'Copy this reply' }, () => block.items.values().next().value.text);
  const el = h('div', { class: 'msg-agent' }, body.el, copy);
  const update = () => {
    const [item] = block.items.values();
    copy.hidden = item.streaming;
    if (item.streaming) return body.update(item.text);
    body.finish(item.text);
    links?.find(item, body.names());
  };
  update();
  return { el, update, parts: () => [body.el] };
}

function createNotice(block, _pictures, { goBack }) {
  const text = h('span');
  const mark = icon('error');
  const el = h('div', { class: 'msg-notice' }, mark, text);
  const [first] = block.items.values();
  const offer = first.copies && goBack?.offer(el);
  if (offer) text.setAttribute('role', 'status'); // it changes when the button is used
  const update = () => {
    const [item] = block.items.values();
    offer?.(item);
    el.dataset.tone = item.tone;
    mark.style.display = item.tone === 'error' ? '' : 'none';
    setText(text, item.text);
  };
  update();
  return { el, update };
}

// A view: el, update(), parts(id): the elements with the words of that item, and reveal(id) when it can be folded away.
const VIEWS = { user: createUserMessage, assistant: createReply, tool: createToolRun, notice: createNotice };
const isBlank = (item) => item.kind === 'assistant' && !item.text.trim();

/**
 * pictures: see createPictures in pictures.js. links: see createFileLinks in file-links.js
 * loadOlder() puts what was said before in front with prepend(), and resolves with whether there can be more
 * onDraw(redrawn) is called when something else can be in view
 * goBack: see goback.js. Left out: Claude cannot go back to an earlier message here
 */
export function createTranscript(pictures, { links = null, loadOlder = async () => false, onDraw = () => {}, goBack = null } = {}) {
  const list = h('div', { class: 'talk-list' });
  const top = createTop({ retry: () => askOlder() });
  const message = h('div', { class: 'talk-message', hidden: true });
  const activity = h('span');
  const time = h('span', { class: 'talk-tail-time' });
  const tail = h('div', { class: 'talk-tail', hidden: true }, icon('working'), activity, time);
  const inner = h('div', { class: 'talk-inner' }, message, top.el, list, tail);
  const scroller = h('div', { class: 'talk-scroll', role: 'region', 'aria-label': 'Conversation', tabindex: 0 }, inner);
  const jump = button({ class: 'talk-jump', hidden: true }, icon('down'), 'Jump to latest');
  const el = h('div', { class: 'talk' }, scroller, jump);

  let blocks = []; // { kind, items: Map, open, view }
  let blockOf = new Map(); // item id -> block
  let first = 0; // blocks[first..last) are on the page
  let last = 0;
  let apart = false; // what comes after `last` is left off the page: something far above it is being looked at
  let stuck = true;
  let held = false; // something was looked up, so the end is not followed until the reader moves
  let lastTop = 0;
  let frame = 0;
  let doing = null;
  let since = 0; // when that began, or 0 when it is not known
  let older = false; // there can be more before blocks[0], which the page does not have yet
  let asking = null;
  const dirty = new Set();

  function pin() {
    scroller.scrollTop = scroller.scrollHeight;
    lastTop = scroller.scrollTop;
  }

  const gap = () => scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
  const canStick = () => !apart && !held;
  const drawJump = () => (jump.hidden = stuck || (gap() < 80 && !apart));

  function place(item) {
    const end = blocks.at(-1);
    if (item.kind === 'tool' && end?.kind === 'tool') {
      end.items.set(item.id, item);
      blockOf.set(item.id, end);
      return end;
    }
    const block = { kind: item.kind, items: new Map([[item.id, item]]), open: false, view: null };
    blocks.push(block);
    blockOf.set(item.id, block);
    return block;
  }

  function draw(from, to) {
    const piece = document.createDocumentFragment();
    for (const block of blocks.slice(from, to)) {
      block.view = (VIEWS[block.kind] ?? createNotice)(block, pictures, { links, goBack });
      piece.append(block.view.el);
    }
    return piece;
  }

  /** Puts blocks[from..to) on the page in place of what is there. */
  function redraw(from, to) {
    for (const block of blocks.slice(first, last)) block.view = null;
    list.replaceChildren(draw(from, to));
    first = from;
    last = to;
    apart = last < blocks.length;
    drawTop();
    drawTail();
  }

  function drawNewer() {
    const to = Math.min(blocks.length, last + CHUNK);
    list.append(draw(last, to));
    last = to;
    apart = last < blocks.length;
    drawTail();
  }

  function drawOlder() {
    if (first === 0) return;
    const from = Math.max(0, first - CHUNK);
    // Keep what is being read exactly where it is. The browser's own anchoring would move it a second time.
    scroller.style.overflowAnchor = 'none';
    const before = scroller.scrollHeight;
    list.prepend(draw(from, first));
    first = from;
    drawTop();
    scroller.scrollTop += scroller.scrollHeight - before;
    lastTop = scroller.scrollTop;
    requestAnimationFrame(() => (scroller.style.overflowAnchor = ''));
  }

  /** Brings in what is above: first what is only not drawn yet, then what was said before that. */
  function reachUp() {
    const near = (scroller.scrollTop < 600 && !stuck) || scroller.scrollHeight <= scroller.clientHeight;
    if (!near || !blocks.length) return;
    if (first > 0) drawOlder();
    else if (older && !top.failed) askOlder();
  }

  async function askOlder() {
    if (asking) return;
    const run = (asking = Symbol('older'));
    top.set('');
    const slow = setTimeout(() => asking === run && top.set('loading'), 300);
    try {
      const more = await loadOlder();
      if (asking === run) older = more;
    } catch {
      if (asking === run) top.set('failed');
    }
    clearTimeout(slow);
    if (asking !== run) return; // another chat is on the page by now
    asking = null;
    reachUp();
  }

  function drawTop() {
    const [item] = blocks[0]?.items.values() ?? [];
    if (!item || older === null) top.set('none');
    else if (older || first > 0) top.set('');
    else top.set('start', item.at);
  }

  /** Drops the oldest part from the page again while the reader is at the end, so a long day stays light. */
  function trim() {
    if (!stuck || last - first <= TRIM_AT) return;
    const keepFrom = last - CHUNK;
    for (const block of blocks.slice(first, keepFrom)) {
      block.view.el.remove();
      block.view = null;
    }
    first = keepFrom;
    drawTop();
  }

  function flush() {
    frame = 0;
    for (const block of dirty) block.view?.update();
    dirty.clear();
    if (last < blocks.length && !apart) {
      list.append(draw(last, blocks.length));
      last = blocks.length;
    }
    trim();
    drawTail();
    onDraw(true);
  }

  function queue() {
    frame ||= requestAnimationFrame(flush);
  }

  // Shown between steps, when nothing else on the page is moving.
  function drawTail() {
    const items = blocks.at(-1)?.items;
    const end = items && [...items.values()].at(-1);
    const busy = end?.status === 'running' || end?.streaming;
    tail.hidden = doing === null || Boolean(busy) || apart;
    if (doing !== null) setText(activity, doing);
    drawTime();
  }

  function drawTime() {
    const took = Date.now() - since;
    setText(time, !tail.hidden && since > 0 && took >= LONG ? ticking(took) : '');
  }

  scroller.addEventListener(
    'scroll',
    () => {
      const at = scroller.scrollTop;
      const left = gap();
      if (left <= 2) stuck = canStick();
      else if (at < lastTop) stuck = false;
      else if (left < 24) stuck = canStick();
      lastTop = at;
      reachUp();
      if (apart && left < 600) drawNewer();
      drawJump();
      onDraw(false);
    },
    { passive: true },
  );
  // A small nudge upwards has to win over text that is still arriving.
  scroller.addEventListener(
    'wheel',
    (event) => {
      if (event.deltaY < 0 && scroller.scrollTop > 0) stuck = false;
    },
    { passive: true },
  );
  for (const type of ['wheel', 'pointerdown', 'keydown']) scroller.addEventListener(type, () => (held = false), { passive: true });

  const sizes = new ResizeObserver(() => {
    if (stuck) pin();
    else if (gap() <= 2) stuck = canStick();
    reachUp();
    if (apart && gap() < 600) drawNewer();
    drawJump();
    onDraw(false);
  });
  sizes.observe(scroller);
  sizes.observe(inner);

  // Opening a run of steps keeps its heading where it was clicked instead of following the end. So does a question.
  list.addEventListener('click', (event) => event.target.closest('.run-head, .step-more, .msg-back') && (stuck = false), true);

  function toLatest() {
    if (apart) redraw(Math.max(0, blocks.length - CHUNK), blocks.length);
    held = false;
    stuck = true;
    pin();
    jump.hidden = true;
  }

  jump.addEventListener('click', () => {
    toLatest();
    scroller.focus({ preventScroll: true });
  });

  return {
    el,
    toLatest,

    /**
     * Replaces everything, for another agent or a freshly loaded conversation. more: whether there can be older messages.
     * Left out: this has no beginning worth telling about.
     */
    show(items, { more = null } = {}) {
      cancelAnimationFrame(frame);
      links?.forget();
      asking = null;
      older = more;
      frame = 0;
      dirty.clear();
      blocks = [];
      blockOf = new Map();
      for (const item of items) if (!isBlank(item)) place(item);
      first = last = 0;
      redraw(Math.max(0, blocks.length - CHUNK), blocks.length);
      message.hidden = true;
      toLatest();
      reachUp();
    },

    /** Puts older items in front of the ones that are here. What is being read stays where it is. */
    prepend(items, { more }) {
      older = more;
      const here = blocks;
      blocks = [];
      for (const item of items) if (!isBlank(item)) place(item);
      const [seam] = here;
      if (seam?.kind === 'tool' && blocks.at(-1)?.kind === 'tool') {
        // The same run of steps, cut in two.
        const { items: before } = blocks.pop();
        seam.items = new Map([...before, ...seam.items]);
        for (const id of before.keys()) blockOf.set(id, seam);
        dirty.add(seam);
        queue();
      }
      first += blocks.length;
      last += blocks.length;
      blocks = [...blocks, ...here];
      drawTop();
      reachUp();
    },

    /** Whether the page stays at something that was looked up. It does until the reader moves on. */
    get isHeld() {
      return held;
    },
    letGo: () => (held = false),

    /** Runs a change to what is above the conversation. What is being read stays where it is on the screen. */
    steady(change) {
      const before = scroller.getBoundingClientRect().top;
      change();
      if (!stuck) scroller.scrollTop += scroller.getBoundingClientRect().top - before;
    },

    /** The items in view and up to `margin` px around it: [{ item, parts }]. parts is null for a step that is folded away. */
    inView(margin = 0) {
      const box = scroller.getBoundingClientRect();
      const rect = (n) => blocks[n].view.el.getBoundingClientRect();
      let low = first;
      let high = last;
      while (low < high) {
        const middle = (low + high) >> 1;
        if (rect(middle).bottom < box.top - margin) low = middle + 1;
        else high = middle;
      }
      const seen = [];
      for (let n = low; n < last && rect(n).top <= box.bottom + margin; n++) {
        const { items, view } = blocks[n];
        for (const item of items.values()) seen.push({ item, parts: view.parts?.(item.id) ?? null });
      }
      return seen;
    },

    /**
     * Makes sure an item can be seen, wherever it is, and holds the page there. whole: also what is behind "Show all".
     * Its parts, or null when it is gone.
     */
    reveal(id, whole = false) {
      if (frame) {
        cancelAnimationFrame(frame);
        flush();
      }
      const block = blockOf.get(id);
      const at = blocks.indexOf(block);
      if (at < 0) return null;
      held = true;
      stuck = false;
      if (at < first || at >= last) redraw(Math.max(0, at - CHUNK / 2), Math.min(blocks.length, at + CHUNK / 2));
      block.view.reveal?.(id, whole);
      return block.view.parts?.(id) ?? null;
    },

    /** Scrolls to a range of text, also inside a box that scrolls by itself. */
    bring(range) {
      for (let box = range.startContainer.parentElement; box && box !== scroller; box = box.parentElement) {
        if (box.scrollHeight <= box.clientHeight && box.scrollWidth <= box.clientWidth) continue;
        const { overflowX, overflowY } = getComputedStyle(box);
        const at = range.getBoundingClientRect();
        const edge = box.getBoundingClientRect();
        if (overflowY === 'auto' && (at.top < edge.top || at.bottom > edge.bottom)) box.scrollTop += at.top - edge.top - box.clientHeight / 2;
        if (overflowX === 'auto' && (at.left < edge.left || at.right > edge.right)) box.scrollLeft += at.left - edge.left - box.clientWidth / 2;
      }
      const at = range.getBoundingClientRect();
      const edge = scroller.getBoundingClientRect();
      if (at.top < edge.top + 32 || at.bottom > edge.bottom - 72) scroller.scrollTop += at.top - edge.top - scroller.clientHeight * 0.4;
      if (gap() <= 2) scroller.scrollTop -= 3; // right at the end the browser itself would follow what is added
      lastTop = scroller.scrollTop;
      drawJump();
    },

    /** One line in place of the conversation, with an optional button. */
    say(text, action) {
      message.hidden = text === '';
      message.replaceChildren(h('p', null, text));
      if (action) message.append(button({ class: 'btn', onclick: action.run }, action.label));
    },

    put(item) {
      const block = blockOf.get(item.id);
      if (block) {
        block.items.set(item.id, item);
        dirty.add(block);
      } else {
        if (isBlank(item)) return;
        message.hidden = true;
        dirty.add(place(item));
        if (blocks.length === 1) drawTop();
      }
      queue();
    },

    /** What the agent is doing right now and since when, or null when it is not working. */
    setActivity(text, from = 0) {
      doing = text;
      since = from;
      queue();
    },
    /** Once a second while it works. */
    tick: drawTime,
  };
}
