// The interface on its own, over a plain background, with fake agents.
//
//   ui/demo.html?count=7        how many agents
//   ui/demo.html?signedIn=0     start signed out
//   ui/demo.html?live=0         agents stay as they are
//   ui/demo.html?bright=1       a bright background, to check that text stays readable
//
// window.demo = { store, ui, bridge, calls, emit, patch, fail }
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
const bridge = {};
for (const [name, run] of Object.entries(mock)) {
  bridge[name] = (...args) => {
    calls.push([name, ...args]);
    if (failing.has(name)) return Promise.reject(new Error(failing.get(name)));
    return run(...args);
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
  /** An agent's id from its name. */
  id: (name) => [...store.agents.values()].find((agent) => agent.name === name)?.id,
};

await store.load();
