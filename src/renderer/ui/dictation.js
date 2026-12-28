// The microphone button: speak, and the words are written into the box next to it. Never sends anything by itself.
import { transcribe, warm, engine } from './dictation-engine.js';
import { openMicrophone } from './dictation-mic.js';
import { loudness } from './dictation-segments.js';
import { createStrip } from './dictation-strip.js';
import { fit } from './dictation-text.js';
import { createWriter } from './dictation-writer.js';
import { button, explain, h, icon } from './dom.js';

const HOLD = 400; // ms. Pressing for longer than this means "while I hold it"
const SPEAK = 'Speak now. Press the tick when you are done.';
const LOADING = 'Getting ready. Keep talking, nothing is lost.';
const FORGOTTEN = 120_000; // ms without speech before the microphone is let go
const SVG = 'http://www.w3.org/2000/svg';

let recording = null; // whoever has the microphone. Only one box at a time can

function micIcon() {
  const svg = document.createElementNS(SVG, 'svg');
  for (const [key, value] of Object.entries({ viewBox: '0 0 16 16', 'aria-hidden': 'true', class: 'icon' })) svg.setAttribute(key, value);
  for (const d of ['M8 1.6a2.2 2.2 0 0 0-2.2 2.2v3.8a2.2 2.2 0 0 0 4.4 0V3.8A2.2 2.2 0 0 0 8 1.6z', 'M3.4 7.4a4.6 4.6 0 0 0 9.2 0M8 12v2.4']) {
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

/** Writes at the caret, or over what is selected, as one step that Ctrl+Z takes back. */
function insert(input, text) {
  const { value, selectionStart: start, selectionEnd: end } = input;
  const added = fit(text, value.slice(0, start), value.slice(end));
  const wanted = value.slice(0, start) + added + value.slice(end);
  // Someone writing in another box keeps the keyboard, and a box that is out of sight cannot have it.
  const other = document.activeElement;
  if (other === input || !other?.matches('input, textarea, select')) input.focus({ preventScroll: true });
  if (document.activeElement === input) document.execCommand('insertText', false, added);
  if (input.value !== wanted) {
    input.value = wanted;
    input.setSelectionRange(start + added.length, start + added.length);
    input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: added }));
  }
}

/**
 * Put `el` anywhere near `input`, a textarea that is already on the page or will be. Messages appear right under the box.
 *
 * Only for a box that is shared, like the message box: owner() says whom it belongs to right now, and
 * deliver(owner, change) gets the text when the box has moved on: change(draft) returns the new draft.
 * onChange() is called whenever `active` may have changed.
 */
export function createDictation({ bridge, input, owner = () => null, deliver = () => {}, onChange = () => {} }) {
  const mic = button({ class: 'icon-btn dictate', 'aria-label': 'Dictate', 'aria-pressed': 'false' });
  const said = h('span', { class: 'sr', role: 'status' });
  const el = h('span', { class: 'dictation' }, mic, said);
  const strip = createStrip({
    onCancel: () => cancel(),
    onDownload: download,
    onCancelDownload: () => bridge.speechCancel().catch(() => {}),
    onClose: closeOffer,
  });

  let session = null; // the one on screen: { owner, phase, mic, writer, place, began, loudAt, peak }
  const sessions = new Set(); // also those that are still writing for a box that has moved on

  const say = (text) => (said.textContent = text);

  function drawButton() {
    const phase = session?.phase;
    const on = phase === 'starting' || phase === 'recording';
    mic.setAttribute('aria-pressed', String(on));
    mic.setAttribute('aria-busy', String(phase === 'writing'));
    mic.title = on ? 'Finish (Ctrl+D)' : 'Dictate (Ctrl+D), or hold to talk';
    const picture = on ? 'tick' : phase === 'writing' ? 'working' : 'mic';
    if (mic.dataset.icon !== picture) {
      mic.dataset.icon = picture;
      mic.replaceChildren(picture === 'mic' ? micIcon() : icon(picture));
    }
  }

  function draw() {
    drawButton();
    onChange();
  }

  /** The strip goes right under the box, wherever that is. */
  function attach() {
    if (!strip.el.isConnected) input.after(strip.el);
  }

  function setPhase(mine, phase) {
    mine.phase = phase;
    if (mine !== session) return;
    strip[phase]();
    if (phase === 'recording') say('Listening');
    if (phase === 'writing') say('Writing it down');
    draw();
  }

  /** Takes a session off the screen. */
  function clear(mine) {
    if (mine !== session) return;
    session = null;
    document.removeEventListener('keydown', onKey, true);
    const hadFocus = strip.el.contains(document.activeElement);
    strip.hide();
    if (hadFocus) input.focus({ preventScroll: true });
    draw();
  }

  function end(mine) {
    sessions.delete(mine);
    mine.writer.stop();
    mine.mic?.drop();
    if (recording === mine) recording = null;
    clear(mine);
  }

  function fail(mine, text) {
    if (!sessions.has(mine)) return;
    const shown = mine === session || (session === null && owner() === mine.owner);
    if (mine.writer.text) put(mine, mine.writer.text);
    end(mine);
    if (shown) strip.problem(text);
  }

  // --- Recording ---
  function hear(mine, samples) {
    if (!sessions.has(mine)) return;
    mine.writer.push(samples);
    if (mine.phase === 'writing') return;
    const now = performance.now();
    if (mine.phase === 'starting') {
      mine.began = mine.loudAt = now;
      setPhase(mine, 'recording');
    }
    if (mine.writer.isHearing) mine.loudAt = now;
    const level = loudness(samples);
    mine.peak = Math.max(mine.peak, level);
    strip.setSound(level, (now - mine.began) / 1000);
    strip.setHint(!engine.isReady && now - mine.began > 2500 ? LOADING : SPEAK);
    if (!input.checkVisibility({ visibilityProperty: true })) leave();
    else if (now - mine.loudAt > FORGOTTEN) stop();
  }

  /** `stay` leaves the keyboard on the button, for those who pressed it with a key. */
  async function start({ stay = false } = {}) {
    if (session) return;
    strip.hide();
    const mine = { owner: owner(), phase: '', mic: null, place: null, began: 0, loudAt: 0, peak: -Infinity };
    mine.writer = createWriter({
      transcribe,
      before: input.value.slice(0, input.selectionStart),
      live: () => engine.isFast,
      onText: (settled, open) => mine === session && strip.setWords(settled, open),
    });
    session = mine;
    sessions.add(mine);
    draw();
    try {
      const speech = await bridge.speech();
      if (!sessions.has(mine)) return;
      if (speech.state !== 'ready') {
        end(mine);
        refused = document.activeElement;
        showModel(speech)?.focus({ preventScroll: true });
        return;
      }
    } catch (reason) {
      fail(mine, `Dictation could not start: ${explain(reason, 'something went wrong. Try again.')}`);
      return;
    }

    recording?.stop();
    recording = mine;
    mine.stop = () => (mine === session ? stop() : end(mine));
    document.addEventListener('keydown', onKey, true);
    attach();
    setPhase(mine, 'starting');
    if (!stay) input.focus({ preventScroll: true });
    warm().catch(() => fail(mine, 'The speech model could not be loaded. Close the app, open it again and try once more.'));
    try {
      const opened = await openMicrophone({ onSound: (samples) => hear(mine, samples), onLost: () => mine.stop() });
      mine.mic = opened;
      if (!sessions.has(mine)) opened.drop();
    } catch (reason) {
      fail(mine, reason.message);
    }
  }

  /** Lets go of the microphone and writes down what was said. */
  async function stop() {
    const mine = session;
    if (!mine || mine.phase === 'writing') return;
    if (mine.phase !== 'recording') {
      end(mine);
      return;
    }
    setPhase(mine, 'writing');
    if (recording === mine) recording = null;
    try {
      await mine.mic.close();
      const text = await mine.writer.finish();
      if (!sessions.has(mine)) return;
      if (text) put(mine, text);
      const shown = mine === session;
      end(mine);
      if (!shown) return;
      if (text) say('Written down');
      else {
        const nothing = mine.peak < -90 ? 'The microphone sent no sound. Check that it is not muted.' : 'No speech was heard.';
        strip.note(nothing);
        say(nothing);
      }
    } catch {
      fail(mine, 'The words could not be written down. Try again.');
    }
  }

  /** Stops and throws away what was said. With `of`, everything said for that owner. */
  function cancel(of) {
    for (const mine of [...sessions]) if (of === undefined ? mine === session : mine.owner === of) end(mine);
    if (of === undefined) say('Dictation discarded');
  }

  /** The box is about to show something else, or is going away. What was said still ends up where it belongs. */
  function leave() {
    if (!session) {
      if (strip.state !== 'downloading') strip.hide();
      return;
    }
    const mine = session;
    mine.place = { value: input.value, start: input.selectionStart, end: input.selectionEnd };
    stop();
    clear(mine);
  }

  function put(mine, text) {
    const { place } = mine;
    if (owner() !== mine.owner) {
      deliver(mine.owner, (draft) => {
        const [from, to] = draft === place?.value ? [place.start, place.end] : [draft.length, draft.length];
        const left = draft.slice(0, from);
        const right = draft.slice(to);
        return left + fit(text, left, right) + right;
      });
      return;
    }
    if (place && place.value === input.value) input.setSelectionRange(place.start, place.end);
    insert(input, text);
  }

  // --- The speech model ---
  let refused = null; // where the keyboard was before the offer

  /** Shows how far the download is, or offers it. Returns the button of the offer. */
  function showModel(speech) {
    attach();
    if (speech.state === 'downloading') strip.downloading(speech);
    else if (speech.state !== 'ready') return strip.offer(speech);
    else {
      strip.note('Dictation is ready. Press the microphone and speak.');
      say('Dictation is ready');
    }
    return null;
  }

  function closeOffer() {
    strip.hide();
    (refused?.isConnected && refused !== document.body ? refused : input).focus({ preventScroll: true });
  }

  function download() {
    input.focus({ preventScroll: true });
    bridge.speechDownload().catch((reason) => strip.problem(`The download could not start: ${explain(reason, 'something went wrong. Try again.')}`));
  }

  const stopEvents = bridge.onEvent((event) => {
    if (event.type !== 'speech' || !['offer', 'downloading'].includes(strip.state)) return;
    if (event.speech.state !== 'missing') showModel(event.speech);
    else if (strip.state === 'downloading') strip.hide(); // cancelled
  });

  // --- Mouse and keyboard ---
  function toggle(how) {
    if (session) stop();
    else if (strip.state === 'offer' || strip.state === 'downloading') strip.hide();
    else start(how);
  }

  let pressedAt = 0;
  let releasedAt = -Infinity;
  // The box keeps the keyboard, so Enter, Esc and Ctrl+D go on working there.
  mic.addEventListener('mousedown', (event) => event.preventDefault());
  mic.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || session || strip.state === 'offer' || strip.state === 'downloading') return;
    mic.setPointerCapture(event.pointerId);
    pressedAt = performance.now();
    start();
  });
  mic.addEventListener('pointerup', () => {
    if (!pressedAt) return;
    releasedAt = performance.now();
    if (releasedAt - pressedAt > HOLD) stop();
    pressedAt = 0;
  });
  mic.addEventListener('pointercancel', () => (pressedAt = 0));
  mic.addEventListener('click', (event) => {
    // The click that belongs to the press above has already done its work.
    if (performance.now() - releasedAt > 60) toggle({ stay: event.detail === 0 });
  });

  let keyAt = 0; // when Ctrl+D went down, while it is still down
  const isKey = (event) => event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey && event.key.toLowerCase() === 'd';

  /** While dictating, wherever the keyboard is. Runs before anything else on the page sees the key. */
  function onKey(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    } else if (isKey(event)) {
      event.preventDefault();
      if (!event.repeat) stop();
    } else if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.target === input) {
      // Sending now would leave out what is being said.
      event.preventDefault();
      event.stopPropagation();
      stop();
    }
  }

  function onInputKey(event) {
    if (event.defaultPrevented || event.isComposing || !isKey(event)) return;
    event.preventDefault();
    if (event.repeat) return;
    keyAt = performance.now();
    toggle();
  }
  function onKeyUp(event) {
    if (!keyAt || (event.key.toLowerCase() !== 'd' && event.key !== 'Control')) return;
    if (performance.now() - keyAt > HOLD) stop();
    keyAt = 0;
  }
  const onInput = () => ['note', 'problem'].includes(strip.state) && strip.hide();
  const onHidden = () => document.hidden && stop();

  strip.el.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || strip.state !== 'offer') return;
    event.preventDefault();
    closeOffer();
  });
  input.addEventListener('keydown', onInputKey);
  input.addEventListener('input', onInput);
  window.addEventListener('keyup', onKeyUp);
  document.addEventListener('visibilitychange', onHidden);
  drawButton();

  return {
    el,
    /** True from the press of the button until the words are in the box. */
    get active() {
      return session !== null;
    },
    toggle: () => toggle(),
    stop,
    cancel,
    leave,
    dispose() {
      for (const mine of [...sessions]) end(mine);
      stopEvents();
      input.removeEventListener('keydown', onInputKey);
      input.removeEventListener('input', onInput);
      window.removeEventListener('keyup', onKeyUp);
      document.removeEventListener('visibilitychange', onHidden);
      el.remove();
      strip.el.remove();
    },
  };
}
