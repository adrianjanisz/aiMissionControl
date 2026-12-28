// The interface on its own, over a plain background, with fake agents.
//
//   ui/demo.html?count=7        how many agents
//   ui/demo.html?signedIn=0     start signed out
//   ui/demo.html?live=0         agents stay as they are
//   ui/demo.html?bright=1       a bright background, to check that text stays readable
//
// window.demo = { store, ui, bridge, calls, emit, patch, fail, answer, slow, id }
import { createMockBridge } from '../mock-bridge.js';
import { createStore } from '../store.js';
import { createUI } from './index.js';

const query = new URLSearchParams(location.search);
if (query.get('bright') === '1') {
  document.body.style.background = 'radial-gradient(circle at 60% 45%, #000 0 9%, #fff3dd 10%, #ffb46a 24%, #7a3a12 45%, #04060a 75%)';
}

const mock = createMockBridge({
  count: Number(query.get('count') ?? 7),
  live: query.get('live') !== '0',
  signedIn: query.get('signedIn') !== '0',
});

const listeners = new Set();
const calls = []; // every call made to the bridge: [name, ...arguments]
const failing = new Map(); // name -> message
const answers = new Map(); // name -> what the call gives back
const delays = new Map(); // name -> ms
const bridge = {};
for (const [name, run] of Object.entries(mock)) {
  bridge[name] = async (...args) => {
    calls.push([name, ...args]);
    if (delays.has(name)) await new Promise((done) => setTimeout(done, delays.get(name)));
    if (failing.has(name)) throw new Error(failing.get(name));
    return answers.has(name) ? structuredClone(answers.get(name)) : run(...args);
  };
}
bridge.onEvent = (fn) => {
  listeners.add(fn);
  const stop = mock.onEvent(fn);
  return () => {
    listeners.delete(fn);
    stop();
  };
};

const emit = (event) => listeners.forEach((fn) => fn(structuredClone(event)));

const store = createStore(bridge);
const ui = createUI({ root: document.getElementById('ui'), store, bridge });

window.demo = {
  store,
  ui,
  bridge,
  calls,
  /** Sends an event as if it came from the engine. */
  emit,
  /** Changes an agent as the page sees it: patch(id, { status: 'done' }) */
  patch: (id, changes) => emit({ type: 'agent', agent: { ...store.agents.get(id), ...changes } }),
  /** Makes a call fail from now on; no message makes it work again. */
  fail: (name, message) => (message ? failing.set(name, message) : failing.delete(name)),
  /** Gives a call a fixed answer from now on; no value gives it its own answer back. */
  answer: (name, value) => (value === undefined ? answers.delete(name) : answers.set(name, value)),
  /** Makes a call take this many ms longer. */
  slow: (name, ms) => delays.set(name, ms),
  /** An agent's id from its name. */
  id: (name) => [...store.agents.values()].find((agent) => agent.name === name)?.id,
};

await store.load();
