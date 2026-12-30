// The scene on its own, with fake agents. Open space/demo.html?count=9 and use window.demo in the console.
// ?live=0 stops the fake agents from changing, for pictures that can be compared.
import { createMockBridge } from '../mock-bridge.js';
import { createSpace } from './index.js';

const query = new URLSearchParams(location.search);
const bridge = createMockBridge({ count: Number(query.get('count') ?? 9), live: query.get('live') !== '0' });
const agents = new Map();
const log = [];

const container = document.getElementById('space');
const options = {
  container,
  onSelect: (id, helperId) => { log.push(helperId ? ['select', id, helperId] : ['select', id]); space.focus(id); },
  onCore: () => log.push(['core']),
};
let space = createSpace(options);

const sync = () => space.sync([...agents.values()]);
const nth = (n) => [...agents.keys()][n];

bridge.onEvent((event) => {
  if (event.type === 'agent') agents.set(event.agent.id, event.agent);
  else if (event.type === 'removed') agents.delete(event.id);
  else return;
  sync();
});

const HELPERS = [['Check links', 'Reading work/kites.html'], ['Find photos', 'Searching the web'], ['npm run dev', '']];
function helper(k) {
  const [name, activity] = HELPERS[k % HELPERS.length];
  const kind = activity ? 'helper' : 'command';
  return { id: `m${k}`, name: k < HELPERS.length ? name : `${name} ${k + 1}`, kind, status: 'working', activity, startedAt: Date.now() };
}

for (const agent of await bridge.list()) agents.set(agent.id, agent);
sync();

window.demo = {
  agents,
  log,
  get space() { return space; },
  /** Fly to agent n (0 is the first), or back to the map with null. */
  focus(n) { space.focus(n === null ? null : nth(n)); },
  inset(px) { space.setInset(px); },
  /** Give agent n a status: idle, working, needs, done or error. */
  status(n, status, activity) {
    const words = { idle: '', working: 'Editing draft.md', needs: 'Wants to run a command', done: 'Finished', error: 'Stopped with an error' };
    const agent = agents.get(nth(n));
    agents.set(agent.id, { ...agent, status, activity: activity ?? words[status] });
    sync();
  },
  all(status) { for (let n = 0; n < agents.size; n++) this.status(n, status); },
  /** Gives agent n this many moons. Every third is a command. */
  helpers(n, count) {
    const agent = agents.get(nth(n));
    agents.set(agent.id, { ...agent, helpers: Array.from({ length: count }, (_, k) => helper(k)) });
    sync();
  },
  /** Changes the k-th of them: { name, status, activity }. */
  helper(n, k, changes) {
    const agent = agents.get(nth(n));
    agents.set(agent.id, { ...agent, helpers: agent.helpers.map((one, at) => (at === k ? { ...one, ...changes } : one)) });
    sync();
  },
  rename(n, name) {
    const agent = agents.get(nth(n));
    agents.set(agent.id, { ...agent, name });
    sync();
  },
  /** Any id: the id decides how the world looks. */
  put(id, name, status = 'idle', cwd = '') {
    agents.set(id, { id, name, status, cwd, activity: '', helpers: [], createdAt: Date.now(), updatedAt: Date.now() });
    sync();
  },
  /** Who sits where: folder, place, seat. */
  seats: () => space.debug.list.map(({ id, key, world }) => [agents.get(id)?.name ?? 'leaving', key.split('\\').at(-1), world.system.slot, world.seat]),
  /** One world of each kind, in place of the fake agents. Resolves to their kinds in order. */
  async kinds(status = 'idle') {
    const { describeWorld } = await import('./palette.js');
    agents.clear();
    const found = [];
    for (let n = 0; found.length < 7 && n < 500; n++) {
      const { kind } = describeWorld(`kind-${n}`);
      if (found.includes(kind)) continue;
      found.push(kind);
      this.put(`kind-${n}`, kind.toLowerCase(), status);
    }
    return found;
  },
  async add(name = 'New world') { return (await bridge.create({ name, prompt: '' })).id; },
  remove(n) { return bridge.remove(nth(n)); },
  /** Numbers for checks: quality level, draw calls, memory. */
  stats() {
    const { quality, renderer, rig, list } = space.debug;
    const { memory, render, programs } = renderer.info;
    return { level: quality.level, frame: +(quality.mean * 1000).toFixed(1), worlds: list.length, geometries: memory.geometries, textures: memory.textures, programs: programs.length, calls: render.calls, distance: +rig.camera.position.length().toFixed(1) };
  },
  /** 0 is the best, 6 the lightest. The scene picks for itself again when frames run slow or smooth. */
  quality(level) { space.debug.setQuality(level); },
  loseContext() {
    const lose = space.debug.renderer.getContext().getExtension('WEBGL_lose_context');
    lose.loseContext();
    setTimeout(() => lose.restoreContext(), 400);
  },
  /** Tears the scene down and builds it again. */
  restart() {
    space.dispose();
    space = createSpace(options);
    sync();
  },
};
