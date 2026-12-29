// The conversation. Only the newest part is on the page at first; older parts are added as you scroll up.
import { button, h, icon, setText } from './dom.js';
import { createMarkdown } from './markdown.js';
import { createToolRun } from './toolrun.js';

const CHUNK = 50;
const TRIM_AT = 200;

function createUserMessage(block, pictures) {
  const text = h('div', { class: 'msg-user-text' });
  const shown = pictures.createShown({ one: [280, 210], few: [160, 96], crowd: [110, 64] });
  const { by } = block.items.values().next().value; // only when it was not you
  const el = h('div', { class: 'msg-user' }, h('span', { class: by ? 'msg-by' : 'sr' }, by ? `${by} asked` : 'You:'), shown.el, text);
  const update = () => {
    const [item] = block.items.values();
    shown.update(item);
    text.hidden = item.text === '';
    setText(text, item.text);
    if (item.at) text.title = new Date(item.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  };
  update();
  return { el, update };
}

function createReply(block) {
  const body = createMarkdown();
  const el = h('div', { class: 'msg-agent' }, body.el);
  const update = () => {
    const [item] = block.items.values();
    if (item.streaming) body.update(item.text);
    else body.finish(item.text);
  };
  update();
  return { el, update };
}

function createNotice(block) {
  const text = h('span');
  const mark = icon('error');
  const el = h('div', { class: 'msg-notice' }, mark, text);
  const update = () => {
    const [item] = block.items.values();
    el.dataset.tone = item.tone;
    mark.style.display = item.tone === 'error' ? '' : 'none';
    setText(text, item.text);
  };
  update();
  return { el, update };
}

const VIEWS = { user: createUserMessage, assistant: createReply, tool: createToolRun, notice: createNotice };
const isBlank = (item) => item.kind === 'assistant' && !item.text.trim();

/** pictures: see createPictures in pictures.js */
export function createTranscript(pictures) {
  const list = h('div', { class: 'talk-list' });
  const message = h('div', { class: 'talk-message', hidden: true });
  const activity = h('span');
  const tail = h('div', { class: 'talk-tail', hidden: true }, icon('working'), activity);
  const inner = h('div', { class: 'talk-inner' }, message, list, tail);
  const scroller = h('div', { class: 'talk-scroll', role: 'region', 'aria-label': 'Conversation', tabindex: 0 }, inner);
  const jump = button({ class: 'talk-jump', hidden: true }, icon('down'), 'Jump to latest');
  const el = h('div', { class: 'talk' }, scroller, jump);

  let blocks = []; // { kind, items: Map, open, view }
  let blockOf = new Map(); // item id -> block
  let first = 0; // blocks[first..last) are on the page
  let last = 0;
  let stuck = true;
  let lastTop = 0;
  let frame = 0;
  let doing = null;
  const dirty = new Set();

  function pin() {
    scroller.scrollTop = scroller.scrollHeight;
    lastTop = scroller.scrollTop;
  }

  const gap = () => scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;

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
      block.view = (VIEWS[block.kind] ?? createNotice)(block, pictures);
      piece.append(block.view.el);
    }
    return piece;
  }

  function drawOlder() {
    if (first === 0) return;
    const from = Math.max(0, first - CHUNK);
    // Keep what is being read exactly where it is. The browser's own anchoring would move it a second time.
    scroller.style.overflowAnchor = 'none';
    const before = scroller.scrollHeight;
    list.prepend(draw(from, first));
    first = from;
    scroller.scrollTop += scroller.scrollHeight - before;
    lastTop = scroller.scrollTop;
    requestAnimationFrame(() => (scroller.style.overflowAnchor = ''));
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
  }

  function flush() {
    frame = 0;
    for (const block of dirty) block.view?.update();
    dirty.clear();
    if (last < blocks.length) {
      list.append(draw(last, blocks.length));
      last = blocks.length;
    }
    trim();
    drawTail();
  }

  function queue() {
    frame ||= requestAnimationFrame(flush);
  }

  // Shown between steps, when nothing else on the page is moving.
  function drawTail() {
    const items = blocks.at(-1)?.items;
    const end = items && [...items.values()].at(-1);
    const busy = end?.status === 'running' || end?.streaming;
    tail.hidden = doing === null || Boolean(busy);
    if (doing !== null) setText(activity, doing);
  }

  scroller.addEventListener(
    'scroll',
    () => {
      const top = scroller.scrollTop;
      const left = gap();
      if (left <= 2) stuck = true;
      else if (top < lastTop) stuck = false;
      else if (left < 24) stuck = true;
      lastTop = top;
      if (top < 600 && !stuck) drawOlder();
      jump.hidden = stuck || left < 80;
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

  const sizes = new ResizeObserver(() => {
    if (stuck) pin();
    else if (gap() <= 2) stuck = true;
    jump.hidden = stuck || gap() < 80;
  });
  sizes.observe(scroller);
  sizes.observe(inner);

  // Opening a run of steps keeps its heading where it was clicked instead of following the end.
  list.addEventListener('click', (event) => event.target.closest('.run-head, .step-more') && (stuck = false), true);

  function toLatest() {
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

    /** Replaces everything, for another agent or a freshly loaded conversation. */
    show(items) {
      cancelAnimationFrame(frame);
      frame = 0;
      dirty.clear();
      blocks = [];
      blockOf = new Map();
      for (const item of items) if (!isBlank(item)) place(item);
      last = blocks.length;
      first = Math.max(0, last - CHUNK);
      list.replaceChildren(draw(first, last));
      message.hidden = true;
      drawTail();
      toLatest();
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
      }
      queue();
    },

    /** What the agent is doing right now, or null when it is not working. */
    setActivity(text) {
      doing = text;
      queue();
    },
  };
}
