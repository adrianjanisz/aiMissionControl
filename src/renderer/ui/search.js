// Ctrl+F in a chat: the bar above the conversation, and going from one place to the next.
import { button, h, icon, setText } from './dom.js';
import { createFinder } from './find.js';
import { mark, rangesOf } from './marks.js';

export function createSearch({ store, transcript, onClose }) {
  const finder = createFinder();
  const input = h('input', { class: 'field', type: 'text', 'aria-label': 'Search in this chat', placeholder: 'Search in this chat', spellcheck: 'false', autocomplete: 'off' });
  const count = h('span', { class: 'search-count', role: 'status' });
  const up = button({ class: 'icon-btn small', 'aria-label': 'Previous', title: 'Previous (Shift+Enter)', onclick: () => go(-1) }, icon('send'));
  const down = button({ class: 'icon-btn small', 'aria-label': 'Next', title: 'Next (Enter)', onclick: () => go(1) }, icon('down'));
  const shut = button({ class: 'icon-btn small', 'aria-label': 'Close search', title: 'Close search (Esc)', onclick: () => close() }, icon('close'));
  const olderText = h('span', { role: 'status' });
  const olderButton = button({ class: 'search-more', onclick: () => (loading ? stopOlder() : searchOlder()) });
  const older = h('div', { class: 'search-older', hidden: true }, olderText, olderButton);
  const el = h('div', { class: 'search', role: 'search', hidden: true }, h('div', { class: 'search-row' }, input, count, up, down, shut), older);

  let id = null; // the chat that is searched. null: closed
  let spot = null; // the place that is shown
  let from = null; // the item where looking starts while the words are typed
  let loading = null; // set while older messages are being added
  let failed = false;
  let sure = false; // it is known whether there are older messages
  let frame = 0;
  let painted = null; // what was in view when the marks were made. null: something changed since then

  const items = () => store.items(id);

  // --- What the bar says ---
  function draw() {
    const { total, number } = finder.tally(items(), spot);
    let text = '';
    if (finder.needle) text = number ? `${number.toLocaleString()} of ${total.toLocaleString()}` : total ? `${total.toLocaleString()} found` : 'No matches';
    setText(count, text);
    up.disabled = down.disabled = total === 0;
    drawOlder();
  }

  function drawOlder() {
    setText(olderText, loading ? 'Loading older messages' : failed ? 'Older messages could not be loaded.' : 'Older messages are not searched yet');
    setText(olderButton, loading ? 'Stop' : failed ? 'Try again' : 'Search them too');
    const hide = !loading && !(sure && store.hasOlder(id));
    if (hide !== older.hidden) {
      const hadFocus = older.contains(document.activeElement);
      transcript.steady(() => (older.hidden = hide));
      if (hide && hadFocus) input.focus({ preventScroll: true });
    }
  }

  // --- Marks ---
  function paint(changed = true) {
    if (id === null) return;
    if (changed) painted = null;
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      if (id === null) return;
      if (painted === null) draw();
      const seen = finder.needle ? transcript.inView(400).filter(({ item, parts }) => parts && finder.count(item)) : [];
      const view = seen.map(({ item }) => item.id).join();
      if (view === painted) return;
      painted = view;
      let current = null;
      const ranges = seen.flatMap(({ item, parts }) => {
        const found = rangesOf(parts, finder.needle);
        if (item.id === spot?.id) current = found[Math.min(spot.n, found.length - 1)] ?? null;
        return found;
      });
      mark(ranges, current);
    });
  }

  function show(next) {
    spot = next;
    draw();
    paint();
    if (!spot) return;
    const placesIn = (parts) => (parts ? rangesOf(parts, finder.needle) : []);
    let found = placesIn(transcript.reveal(spot.id));
    const item = items().find((other) => other.id === spot.id);
    if (found.length < finder.count(item)) found = placesIn(transcript.reveal(spot.id, true)); // some of it is behind "Show all"
    if (found.length) transcript.bring(found[Math.min(spot.n, found.length - 1)]);
  }

  function go(by) {
    if (!finder.needle) return;
    show(spot ? finder.step(items(), spot, by) : finder.near(items(), from));
    from = spot?.id ?? null;
  }

  const lastInView = () => transcript.inView().at(-1)?.item.id ?? null;

  input.addEventListener('input', () => {
    if (!transcript.isHeld) from = lastInView();
    if (finder.look(input.value)) show(finder.near(items(), from));
  });
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    go(event.shiftKey ? -1 : 1);
  });

  // --- Older messages ---
  async function searchOlder() {
    const run = (loading = {});
    failed = false;
    draw();
    try {
      while (loading === run && (await store.loadOlder(id)));
    } catch {
      if (loading === run) failed = true;
    }
    if (loading !== run) return;
    loading = null;
    draw();
  }

  function stopOlder() {
    loading = null;
    draw();
  }

  /** A chat that begins where Claude shortened it has more. For any other, asking for it is the way to know. */
  function checkOlder() {
    if (!store.isLoaded(id)) return;
    const chat = id;
    sure = !store.hasOlder(id) || items()[0]?.tone === 'divider';
    if (sure) return;
    const known = () => {
      if (id !== chat) return;
      sure = true;
      draw();
    };
    store.loadOlder(id).then(known, known);
  }

  /** Works out the texts between other things, so the first letter that is typed does not have to wait for it. */
  function readAhead() {
    const chat = id;
    let n = items().length;
    const some = (deadline) => {
      if (id !== chat) return;
      const list = items();
      n = Math.min(n, list.length);
      while (n > 0 && deadline.timeRemaining() > 1) finder.read(list[--n]);
      if (n > 0) requestIdleCallback(some);
    };
    requestIdleCallback(some);
  }

  function open(chat) {
    if (id === null) {
      id = chat;
      from = lastInView();
      transcript.steady(() => (el.hidden = false));
      checkOlder();
      readAhead();
      draw();
    }
    input.focus({ preventScroll: true });
    input.select();
  }

  function close(refocus = true) {
    if (id === null) return false;
    id = spot = from = loading = null;
    failed = sure = false;
    painted = null;
    input.value = '';
    finder.forget();
    mark([]);
    transcript.letGo();
    transcript.steady(() => (el.hidden = true));
    if (refocus) onClose();
    return true;
  }

  return {
    el,
    open,
    close,
    /** Older messages came in. The place that is shown stays the same. */
    grown() {
      if (id === null) return;
      if (loading && !spot) show(finder.near(items(), from));
      else paint();
    },
    /** The chat was read again. */
    reloaded() {
      if (id === null) return;
      checkOlder();
      paint();
    },
    /** Something else can be in view. redrawn: its text can be new as well. */
    drawn: (redrawn) => paint(redrawn),
  };
}
