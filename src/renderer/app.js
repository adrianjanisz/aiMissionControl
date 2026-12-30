import { createMockBridge } from './mock-bridge.js';
import { createSpace } from './space/index.js';
import { createStore } from './store.js';
import { createUI } from './ui/index.js';

// Settings saved under the app's old name.
for (const key of Object.keys(localStorage)) {
  if (!key.startsWith('event-horizon.')) continue;
  localStorage.setItem(key.replace('event-horizon.', 'mission-control.'), localStorage.getItem(key));
  localStorage.removeItem(key);
}

const bridge = window.bridge ?? createMockBridge();
const store = createStore(bridge);

const ui = createUI({ root: document.getElementById('ui'), store, bridge });
const space = createSpace({
  container: document.getElementById('space'),
  onSelect: (id, helperId) => store.select(id, helperId),
  onCore: () => ui.openCreate(),
});

ui.onInset((px) => space.setInset(px));
ui.onCorner((width, height) => space.setCorner(width, height));
ui.onRest((resting) => space.setResting(resting));

// Many events can land in one frame; the scene only needs the latest state once.
let queued = false;
function syncSpace() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    space.sync([...store.agents.values()]);
  });
}

setInterval(syncSpace, 60_000); // "5 min ago" has to keep up with the time

store.subscribe((change) => {
  if (change.type === 'agent' || change.type === 'removed') syncSpace();
  if (change.type !== 'select') return;
  space.focus(change.id);
  bridge.watch(change.id).catch(() => {}); // the panel says so itself when a chat cannot be read
});

// Clicking a notification opens the agent it was about.
bridge.onEvent((event) => {
  if (event.type === 'open') store.select(event.id);
});

// After a crash or F5 the page comes back with the chat that was open. A newly opened app starts at the map.
const OPEN = 'mission-control.open';
const before = sessionStorage.getItem(OPEN);
store.subscribe((change) => change.type === 'select' && sessionStorage.setItem(OPEN, change.id ?? ''));
await store.load();
if (before && store.selected === null) store.select(before);
