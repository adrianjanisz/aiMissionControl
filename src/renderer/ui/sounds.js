// A soft sound when an agent finishes, needs you or stops, and the button that turns them off. Also while the window is
// out of sight: that is when they matter most.
import { onMicrophone } from './dictation-mic.js';
import { button, setIcon } from './dom.js';
import { createEar, isTurn } from './sounds-rules.js';
import { RATE, render } from './sounds-score.js';

const KEY = 'mission-control.sounds';
const SOON = 0.08; // seconds until a sound starts, so that a more important one can still take its place
const CUT = 0.02;

/** onSound(seconds) is called when one starts, so the music can make room for it. */
export function createSounds({ store, onSound }) {
  let on = localStorage.getItem(KEY) !== 'off';
  let listening = false; // someone is dictating
  let context = null;
  let playing = null; // { source, fader }
  let last = null; // { kind, at }
  const buffers = new Map();
  const ear = createEar();

  function bufferOf(kind) {
    if (!buffers.has(kind)) {
      const sides = render(kind);
      const buffer = new AudioBuffer({ numberOfChannels: 2, length: sides[0].length, sampleRate: RATE });
      sides.forEach((side, n) => buffer.copyToChannel(side, n));
      buffers.set(kind, buffer);
    }
    return buffers.get(kind);
  }

  function hush() {
    playing?.fader.gain.setTargetAtTime(0, context.currentTime, CUT);
    playing?.source.stop(context.currentTime + CUT * 6);
    playing = null;
  }

  function play(kind) {
    context ??= new AudioContext({ latencyHint: 'interactive' });
    context.resume();
    hush();
    const source = new AudioBufferSourceNode(context, { buffer: bufferOf(kind) });
    const fader = new GainNode(context);
    source.connect(fader).connect(context.destination);
    const mine = (playing = { source, fader });
    source.onended = () => {
      fader.disconnect();
      if (playing === mine) playing = null;
      if (!playing) context.suspend(); // nothing to do until the next one
    };
    source.start(context.currentTime + SOON);
    onSound(source.buffer.duration / 2);
  }

  function announce(kind) {
    const now = performance.now() / 1000;
    if (!on || listening || !isTurn(last, kind, now)) return;
    last = { kind, at: now };
    play(kind);
  }

  onMicrophone((open) => {
    listening = open;
    if (open) hush();
  });

  store.subscribe((change) => {
    if (change.type === 'removed') ear.forget(change.id);
    if (change.type !== 'agent') return;
    const looking = { open: store.selected, watched: document.hasFocus() && !document.hidden };
    for (const agent of change.id === null ? store.agents.values() : [store.agents.get(change.id)]) {
      const kind = ear.hear(agent, looking);
      if (kind) announce(kind);
    }
  });

  // --- The button ---
  const el = button({ class: 'icon-btn sounds', 'aria-label': 'Agent sounds', onclick: toggle });

  function draw() {
    setIcon(el, on ? 'bell' : 'silent');
    el.setAttribute('aria-pressed', String(on));
    el.title = on ? 'Agent sounds are on: when one finishes, needs you or stops' : 'Agent sounds are off';
  }

  function toggle() {
    on = !on;
    localStorage.setItem(KEY, on ? 'on' : 'off');
    draw();
    if (!on) hush();
    else if (!listening) play('done'); // so they know what to listen for
  }

  draw();
  return { el };
}
