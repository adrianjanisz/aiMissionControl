// Fake agents that behave like real ones, for `npm run demo` and the harness pages. Never talks to Claude.
const MIN = 60_000;

const STEPS = [
  ['Read', 'Reading notes.md', 'notes.md', '42 lines'],
  ['WebSearch', 'Searching the web', 'tidal locking exoplanets', '8 results'],
  ['Edit', 'Editing draft.md', 'draft.md', '+18 −4'],
  ['Bash', 'Running a command', 'npm test', '14 passed'],
  ['Write', 'Writing summary.md', 'summary.md', '1.2 KB'],
];

const REPLY = [
  'I went through your notes and pulled the argument together.\n\n',
  '**What changed**\n\n',
  '- The intro now states the claim in one sentence\n',
  '- Section two uses the 1927 flood as its main example\n',
  '- I cut the paragraph that repeated the conclusion\n\n',
  'The draft is in `draft.md`. ',
  'The one gap left is a source for the population figure.',
];

export function createMockBridge({ count = 7, live = true, signedIn = true } = {}) {
  const listeners = new Set();
  const agents = new Map();
  const items = new Map();
  let serial = 0;
  let auth = { state: signedIn ? 'in' : 'out', message: '' };

  const uid = (prefix) => `${prefix}-${++serial}`;
  const emit = (event) => {
    const copy = structuredClone(event);
    queueMicrotask(() => listeners.forEach((fn) => fn(copy)));
  };
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));

  function patch(id, changes) {
    const agent = agents.get(id);
    if (!agent) return;
    Object.assign(agent, changes, { updatedAt: Date.now() });
    emit({ type: 'agent', agent });
  }

  function put(id, item) {
    const list = items.get(id);
    if (!list) return;
    const at = list.findIndex((other) => other.id === item.id);
    if (at < 0) list.push(item);
    else list[at] = item;
    emit({ type: 'item', id, item });
  }

  function seed(name, status, extra = {}) {
    const id = uid('agent');
    const now = Date.now();
    agents.set(id, {
      id,
      name,
      cwd: `C:\\Users\\you\\Documents\\Event Horizon\\${name}`,
      status,
      activity: '',
      mode: 'default',
      model: '',
      createdAt: now - (40 - serial) * MIN,
      updatedAt: now,
      helpers: [],
      pending: null,
      pendingCount: 0,
      turns: 1,
      ...extra,
    });
    items.set(id, [
      { id: uid('i'), kind: 'user', text: `Help me with this: ${name.toLowerCase()}.`, at: now - 9 * MIN },
      { id: uid('i'), kind: 'tool', tool: 'Read', title: 'Reading notes.md', detail: 'notes.md', status: 'ok', output: '42 lines', at: now - 8 * MIN },
      { id: uid('i'), kind: 'tool', tool: 'Edit', title: 'Editing draft.md', detail: 'draft.md', status: 'ok', output: '+18 −4', at: now - 7 * MIN },
      { id: uid('i'), kind: 'assistant', text: REPLY.join(''), streaming: false, at: now - 6 * MIN },
    ]);
    return id;
  }

  const permission = () => ({
    id: uid('p'),
    kind: 'permission',
    tool: 'Bash',
    title: 'Run a command',
    description: 'Install the packages this project needs',
    detail: 'npm install vite three',
    canAlways: true,
    careful: false,
  });

  const question = () => ({
    id: uid('p'),
    kind: 'question',
    questions: [
      {
        question: 'Which citation style does your class use?',
        header: 'Citations',
        multiSelect: false,
        options: [
          { label: 'MLA', description: 'Common in English and humanities' },
          { label: 'APA', description: 'Common in social sciences' },
          { label: 'Chicago', description: 'Common in history' },
        ],
      },
    ],
  });

  const SEEDS = [
    ['History essay', 'needs', { activity: 'Has a question', pending: question(), pendingCount: 1 }],
    ['Portfolio site', 'working', { activity: 'Editing styles.css', helpers: [{ id: 'h1', name: 'Check links', status: 'working' }, { id: 'h2', name: 'Find photos', status: 'working' }] }],
    ['Chem lab report', 'done', { activity: 'Finished' }],
    ['Roblox karambit pass', 'working', { activity: 'Running tests' }],
    ['Summer budget', 'idle'],
    ['NFL model tweaks', 'needs', { activity: 'Wants to run a command', pending: permission(), pendingCount: 1 }],
    ['Discord bot', 'error', { activity: 'Stopped with an error' }],
    ['Spanish flashcards', 'working', { activity: 'Writing deck-04.csv', helpers: [{ id: 'h3', name: 'Check accents', status: 'working' }] }],
    ['Trip to Kraków', 'idle'],
    ['Resume rewrite', 'done', { activity: 'Finished' }],
    ['Physics problem set about rotating reference frames', 'working', { activity: 'Reading chapter-11.pdf' }],
    ['Guitar tab cleanup', 'idle'],
  ];
  for (let n = 0; n < count; n++) {
    const [name, status, extra] = SEEDS[n % SEEDS.length];
    seed(n < SEEDS.length ? name : `${name} ${Math.floor(n / SEEDS.length) + 1}`, status, structuredClone(extra ?? {}));
  }

  const runs = new Map(); // id -> token, so a stopped turn quits

  async function stream(id, run) {
    const item = { id: uid('i'), kind: 'assistant', text: '', streaming: true, at: Date.now() };
    put(id, { ...item });
    for (const word of REPLY.join('').match(/\S+\s*/g)) {
      if (runs.get(id) !== run) break;
      item.text += word;
      const list = items.get(id);
      const at = list?.findIndex((other) => other.id === item.id) ?? -1;
      if (at >= 0) list[at] = { ...item };
      emit({ type: 'delta', id, itemId: item.id, text: word });
      await wait(35);
    }
    put(id, { ...item, streaming: false });
  }

  async function turn(id, { ask = false } = {}) {
    const run = Symbol('turn');
    runs.set(id, run);
    const alive = () => runs.get(id) === run && agents.has(id);
    patch(id, { status: 'working', activity: 'Thinking' });
    await wait(900);
    for (const [tool, title, detail, output] of STEPS.slice(0, 3)) {
      if (!alive()) return;
      const item = { id: uid('i'), kind: 'tool', tool, title, detail, status: 'running', output: '', at: Date.now() };
      put(id, item);
      patch(id, { activity: title });
      await wait(1400);
      if (!alive()) return;
      put(id, { ...item, status: 'ok', output });
    }
    if (ask && alive()) {
      runs.delete(id);
      patch(id, { status: 'needs', activity: 'Wants to run a command', pending: permission(), pendingCount: 1 });
      return;
    }
    if (!alive()) return;
    patch(id, { activity: 'Writing a reply' });
    await stream(id, run);
    if (!alive()) return;
    runs.delete(id);
    patch(id, { status: 'done', activity: 'Finished', helpers: [], turns: agents.get(id).turns + 1 });
  }

  if (live) {
    let n = 0;
    setInterval(() => {
      const working = [...agents.values()].filter((agent) => agent.status === 'working' && !runs.has(agent.id));
      const agent = working[n % Math.max(1, working.length)];
      if (agent) patch(agent.id, { activity: STEPS[n % STEPS.length][1] });
      n++;
    }, 2600);
  }

  return {
    list: async () => structuredClone([...agents.values()]),
    transcript: async (id) => {
      await wait(120);
      return structuredClone(items.get(id) ?? []);
    },
    async create({ name, prompt, cwd, mode = 'default', model = '' }) {
      const id = seed(name || prompt.slice(0, 32) || 'New agent', 'idle', { mode, model, turns: 0 });
      if (cwd) agents.get(id).cwd = cwd;
      items.set(id, []);
      emit({ type: 'agent', agent: agents.get(id) });
      if (prompt) {
        put(id, { id: uid('i'), kind: 'user', text: prompt, at: Date.now() });
        turn(id, { ask: true });
      }
      return structuredClone(agents.get(id));
    },
    async send(id, text) {
      put(id, { id: uid('i'), kind: 'user', text, at: Date.now() });
      if (!runs.has(id)) turn(id);
    },
    async interrupt(id) {
      runs.delete(id);
      put(id, { id: uid('i'), kind: 'notice', tone: 'info', text: 'You stopped this turn.', at: Date.now() });
      patch(id, { status: 'idle', activity: '', helpers: [], pending: null, pendingCount: 0 });
    },
    async respond(id, pendingId, response) {
      if (agents.get(id)?.pending?.id !== pendingId) return;
      const text = response.answers ? Object.values(response.answers).join(', ') : response.allow ? 'Allowed' : 'Denied';
      put(id, { id: uid('i'), kind: 'notice', tone: 'info', text, at: Date.now() });
      patch(id, { pending: null, pendingCount: 0 });
      turn(id);
    },
    rename: async (id, name) => patch(id, { name }),
    setMode: async (id, mode) => patch(id, { mode }),
    async markSeen(id) {
      if (agents.get(id)?.status === 'done') patch(id, { status: 'idle', activity: '' });
    },
    async remove(id) {
      runs.delete(id);
      agents.delete(id);
      items.delete(id);
      emit({ type: 'removed', id });
    },
    pickFolder: async () => 'C:\\Users\\you\\Documents\\Homework',
    openFolder: async () => {},
    openLink: async () => {},
    auth: async () => ({ ...auth }),
    async signIn() {
      auth = { state: 'signing-in', message: '' };
      emit({ type: 'auth', auth });
      await wait(1800);
      auth = { state: 'in', message: '' };
      emit({ type: 'auth', auth });
    },
    onEvent(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
