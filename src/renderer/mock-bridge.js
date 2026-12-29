// Fake agents that behave like real ones, for `npm run demo` and the harness pages. Never talks to Claude.
import { EFFORTS, USUAL_EFFORT, nearestEffort } from './efforts.js';
import { drawPicture } from './mock-pictures.js';

const MIN = 60_000;

const MODELS = [
  { value: '', name: 'Default (Opus 5.6)', description: 'For complex work and everyday tasks', efforts: EFFORTS, older: false },
  { value: 'opus', name: 'Opus 5.6', description: 'For complex work and everyday tasks', efforts: EFFORTS, older: false },
  { value: 'sonnet', name: 'Sonnet 5.6', description: 'Most efficient for simpler tasks', efforts: EFFORTS, older: false },
  { value: 'fable', name: 'Fable 5.2', description: 'For your toughest challenges', efforts: EFFORTS, older: false },
  { value: 'haiku', name: 'Haiku 5.5', description: 'Fastest for quick answers', efforts: EFFORTS, older: false },
  { value: 'claude-opus-5-5', name: 'Opus 5.5', description: 'For complex work and everyday tasks', efforts: EFFORTS, older: true },
  { value: 'claude-haiku-4-5-20251001', name: 'Haiku 4.5', description: 'Fastest for quick answers', efforts: [], older: true },
  { value: 'claude-opus-4-6', name: 'Opus 4.6', description: 'For complex work and everyday tasks', efforts: ['low', 'medium', 'high', 'max'], older: true },
];

const COMMANDS = [
  ['compact', 'Shorten what Claude remembers of this chat, to make room', '<optional custom summarization instructions>'],
  ['clear', 'Start over in this chat. Claude forgets what was said before', '[name]', ['reset', 'new']],
  ['goal', 'Keep working until what you describe is done'],
  ['usage', 'Show how much of your plan you have used, and on what', '', ['cost', 'stats']],
  ['context', 'Show what takes up room in this chat’s memory'],
  ['code-review', 'Look for bugs in the latest changes', '[low|medium|high|xhigh|max] [--fix] [--comment] [<pr#>|<branch>|<path>]', ['review']],
  ['security-review', 'Look for security problems in the latest changes'],
  ['simplify', 'Tidy up the latest changes without changing what they do', '[<target>]'],
  ['init', 'Write a CLAUDE.md file that explains this project to Claude'],
  ['recap', 'Sum up this chat in one line'],
  ['dataviz', 'Create ANY chart, graph, plot, dashboard, or data visualization, in ANY output medium — an HTML or React artifact, inline SVG, plotting code…'],
  ['pdf', 'Do anything with PDF files'],
  ['docx', 'Create, read, edit, or manipulate Word documents (.docx) or Word templates (.dotx)'],
  ['xlsx', 'Use this skill any time a spreadsheet file is the primary input or output'],
  ['morning', 'Render the user’s morning brief as a styled HTML artifact, or set it up as a recurring weekday task'],
].map(([name, description, hint = '', aliases = []]) => ({ name, description, hint, aliases }));

// What the demo account has used of its plan. One is far enough to stand out.
const mockLimits = () => {
  const now = Date.now();
  const limit = (id, name, percent, hours) => ({ id, name, percent, resetsAt: now + hours * 60 * MIN, at: now });
  return [limit('five_hour', '5-hour', 78, 1.4), limit('seven_day', 'Weekly', 31, 61), limit('model Fable', 'Weekly, Fable', 12, 61)];
};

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

const PLAN = [
  '# Three new skins for the karambit',
  '**Goal:** every skin works in the shop and in the inventory, without changing the knife itself.',
  '## What changes',
  '1. Add `Frostbite`, `Ember` and `Night market` to `src/skins.luau`, with a price and a rarity each',
  '2. Make a small preview for each one, in the same style as the four that are there',
  '3. Show them in the shop, newest first',
  '## What stays',
  '- The knife’s model and animations\n- Prices of skins people already own',
  '| Skin | Rarity | Price |\n|---|---|---:|\n| Frostbite | Rare | 450 |\n| Ember | Epic | 900 |\n| Night market | Legendary | 1,800 |',
  '## How I check it',
  'Run the tests, then buy each skin once with a test account:\n\n```sh\nrojo build && lune run test\n```',
  'One thing I am not sure about: the shop only has room for six skins at a time. I would add a second page instead of making them smaller.',
].join('\n\n');

export function createMockBridge({ count = 9, live = true, signedIn = true, speechState = 'missing' } = {}) {
  const listeners = new Set();
  const agents = new Map();
  const items = new Map();
  const hidden = new Map();
  const drafts = new Map();
  let serial = 0;
  let auth = { state: signedIn ? 'in' : 'out', message: '' };
  let speech = { state: speechState, progress: 0, size: 412_000_000, message: '' };
  let speechRun = null;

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
      cwd: `C:\\Users\\you\\Documents\\AI Mission Control\\${name}`,
      status,
      activity: '',
      elsewhere: '',
      canOpen: true,
      mode: 'default',
      model: '',
      effort: USUAL_EFFORT,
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

  const helper = (name, activity, minutes, extra = {}) => ({
    id: uid('h'), name, kind: 'helper', status: 'working', activity, startedAt: Date.now() - minutes * MIN, ...extra,
  });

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

  const plan = () => ({
    id: uid('p'),
    kind: 'permission',
    tool: 'ExitPlanMode',
    title: 'The plan is ready',
    description: '',
    detail: PLAN,
    canAlways: false,
    careful: false,
    plan: PLAN,
    next: 'auto',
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
    ['Portfolio site', 'working', { cwd: 'C:\\Users\\you\\Desktop\\portfolio', activity: 'Editing styles.css', helpers: [helper('Check links', 'Reading index.html', 2.4), helper('Find photos', 'Searching the web', 1.1)] }],
    ['Chem lab report', 'done', { activity: 'Finished' }],
    ['Roblox karambit pass', 'working', { cwd: 'C:\\Users\\you\\Desktop\\petryk-game', activity: 'In the Claude app', elsewhere: 'busy' }],
    ['Karambit skins', 'needs', { cwd: 'C:\\Users\\you\\Desktop\\petryk-game', mode: 'plan', activity: 'Has a plan for you', pending: plan(), pendingCount: 1 }],
    ['NFL model tweaks', 'needs', { cwd: 'C:\\Users\\you\\Desktop\\nfl-algorithms', activity: 'Wants to run a command', pending: permission(), pendingCount: 1 }],
    ['Fix the lineup import', 'done', { cwd: 'C:\\Users\\you\\Desktop\\nfl-algorithms', activity: 'Finished' }],
    ['Read last season', 'idle', { cwd: 'C:\\Users\\you\\Desktop\\nfl-algorithms' }],
    ['Discord bot', 'error', { activity: 'Stopped with an error' }],
    ['Summer budget', 'idle'],
    ['Spanish flashcards', 'working', { activity: 'Writing deck-04.csv', helpers: [helper('Check accents', 'Reading deck-03.csv', 0.5)] }],
    ['Trip to Kraków', 'idle'],
    ['Resume rewrite', 'done', { activity: 'Finished' }],
    ['Physics problem set about rotating reference frames', 'working', { activity: 'Reading chapter-11.pdf' }],
    ['Guitar tab cleanup', 'idle'],
  ];
  for (let n = 0; n < count; n++) {
    const [name, status, extra] = SEEDS[n % SEEDS.length];
    seed(n < SEEDS.length ? name : `${name} ${Math.floor(n / SEEDS.length) + 1}`, status, structuredClone(extra ?? {}));
  }

  for (const { id, name } of agents.values()) if (name === 'Karambit skins') drafts.set(id, { text: 'Can you also make a gold one', pictures: [] });

  /** One chat has pictures: two that were sent, and what the agent looked at. Drawn when it is first opened. */
  let drawn = false;
  function addPictures(id) {
    if (drawn || agents.get(id)?.name !== 'Portfolio site') return;
    drawn = true;
    const at = Date.now() - 5 * MIN;
    const look = (n, title, detail, pictures) => ({ id: uid('i'), kind: 'tool', tool: detail ? 'Read' : 'mcp__browser__screenshot', title, detail, status: 'ok', output: '', pictures, at: at + n });
    items.get(id).push(
      { id: uid('i'), kind: 'user', text: 'The cards look cramped on my phone. Can you make them like the second picture?', pictures: [drawPicture(0, 'phone.png', [720, 1480]), drawPicture(1, 'idea.png')], at },
      look(1, 'Reading hero.png', 'images\\hero.png', [drawPicture(2, 'hero.png', [2400, 900])]),
      ...Array.from({ length: 11 }, (_, n) => look(n + 2, 'Using browser: screenshot', '', [drawPicture(n + 3)])),
      { id: uid('i'), kind: 'assistant', text: 'The cards now have room to breathe. On a phone they stack, with 16 pixels between them.', streaming: false, at: at + 20 },
    );
  }

  const added = new Map(); // picture id -> a picture from the message box
  const kept = (ids) => (ids ?? []).map((id) => added.get(id));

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
      const pending = agents.get(id).mode === 'plan' ? plan() : permission();
      patch(id, { status: 'needs', activity: pending.plan ? 'Has a plan for you' : 'Wants to run a command', pending, pendingCount: 1 });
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
      const working = [...agents.values()].filter((agent) => agent.status === 'working' && !agent.elsewhere && !runs.has(agent.id));
      const agent = working[n % Math.max(1, working.length)];
      if (agent) patch(agent.id, { activity: STEPS[n % STEPS.length][1] });
      n++;
    }, 2600);
  }

  return {
    list: async () => structuredClone([...agents.values()]),
    transcript: async (id) => {
      await wait(120);
      addPictures(id);
      return structuredClone(items.get(id) ?? []);
    },
    watch: async () => {},
    async create({ name = '', prompt = '', cwd, mode = 'default', model = '', effort = USUAL_EFFORT }) {
      const id = seed(name || prompt.slice(0, 32) || 'New agent', 'idle', { mode, model, effort, turns: 0, canOpen: false });
      if (cwd) agents.get(id).cwd = cwd;
      items.set(id, []);
      emit({ type: 'agent', agent: agents.get(id) });
      if (prompt) {
        put(id, { id: uid('i'), kind: 'user', text: prompt, at: Date.now() });
        turn(id, { ask: true });
      }
      return structuredClone(agents.get(id));
    },
    async send(id, text, pictures) {
      put(id, { id: uid('i'), kind: 'user', text, pictures: kept(pictures), at: Date.now() });
      if (!runs.has(id)) turn(id);
    },
    draft: async (id) => structuredClone(drafts.get(id) ?? { text: '', pictures: [] }),
    saveDraft: async (id, { text, pictures }) => void drafts.set(id, { text, pictures: kept(pictures) }),
    async addPicture(_id, { name, data }) {
      const { width, height } = await createImageBitmap(new Blob([data]));
      const picture = { id: `${uid('picture')}.png`, name, width, height, url: URL.createObjectURL(new Blob([data])) };
      added.set(picture.id, picture);
      return picture;
    },
    removePicture: async () => {},
    async interrupt(id) {
      runs.delete(id);
      put(id, { id: uid('i'), kind: 'notice', tone: 'info', text: 'You stopped this turn.', at: Date.now() });
      patch(id, { status: 'idle', activity: '', helpers: [], pending: null, pendingCount: 0 });
    },
    async respond(id, pendingId, response) {
      const { pending } = agents.get(id) ?? {};
      if (pending?.id !== pendingId) return;
      if (pending.plan) {
        put(id, { id: uid('i'), kind: 'assistant', text: pending.plan, streaming: false, at: Date.now() });
        const told = response.allow ? 'You started the plan.' : response.message ? `You asked for changes: ${response.message}` : 'You said no to this plan.';
        put(id, { id: uid('i'), kind: 'notice', tone: 'info', text: told, at: Date.now() });
        patch(id, { pending: null, pendingCount: 0, ...(response.allow && { mode: response.mode }) });
        turn(id, { ask: !response.allow });
        return;
      }
      const text = response.answers ? Object.values(response.answers).join(', ') : response.allow ? 'Allowed' : 'Denied';
      put(id, { id: uid('i'), kind: 'notice', tone: 'info', text, at: Date.now() });
      patch(id, { pending: null, pendingCount: 0 });
      turn(id);
    },
    rename: async (id, name) => patch(id, { name }),
    setMode: async (id, mode) => patch(id, { mode }),
    models: async () => structuredClone(MODELS),
    async commands() {
      await wait(250);
      return structuredClone(COMMANDS);
    },
    async setModel(id, model) {
      const efforts = MODELS.find((entry) => entry.value === model).efforts;
      patch(id, { model, effort: nearestEffort(agents.get(id).effort, efforts) });
    },
    setEffort: async (id, effort) => patch(id, { effort }),
    async removal(id) {
      // Every third fake agent works in a folder "the user chose".
      const n = [...agents.keys()].indexOf(id);
      const made = n % 3 !== 2;
      return { folder: made ? agents.get(id).cwd : 'C:\\Users\\you\\Desktop\\chem-lab', made, shared: n === 3, claude: !made, files: n === 4 ? 0 : 3 + n * 4 };
    },
    async hide(id) {
      hidden.set(id, agents.get(id));
      agents.delete(id);
      emit({ type: 'removed', id });
      emit({ type: 'hidden' });
    },
    hidden: async () => [...hidden.values()].map(({ id, name, cwd }) => ({ id, name, cwd })),
    async unhide(id) {
      agents.set(id, hidden.get(id));
      hidden.delete(id);
      emit({ type: 'agent', agent: agents.get(id) });
      emit({ type: 'hidden' });
    },
    async markSeen(id) {
      if (agents.get(id)?.status === 'done') patch(id, { status: 'idle', activity: '' });
    },
    async remove(id) {
      await wait(900);
      runs.delete(id);
      agents.delete(id);
      items.delete(id);
      emit({ type: 'removed', id });
    },
    pickFolder: async () => 'C:\\Users\\you\\Documents\\Homework',
    openFolder: async () => {},
    async openInClaude() {
      await wait(1200);
      throw new Error('This is the demo, so there is no Claude app to open.');
    },
    openLink: async () => {},
    linkMenu: async () => {},
    speech: async () => ({ ...speech }),
    async speechDownload() {
      if (speech.state === 'downloading' || speech.state === 'ready') return;
      const run = (speechRun = Symbol('download'));
      for (let step = 0; step <= 20 && speechRun === run; step++) {
        speech = { ...speech, state: 'downloading', progress: step / 20, message: '' };
        emit({ type: 'speech', speech });
        await wait(150);
      }
      if (speechRun !== run) return;
      speech = { ...speech, state: 'ready', progress: 1 };
      emit({ type: 'speech', speech });
    },
    async speechCancel() {
      speechRun = null;
      speech = { ...speech, state: 'missing', progress: 0 };
      emit({ type: 'speech', speech });
    },
    music: async () => ({ song: '', own: false }),
    pickSong: async () => null,
    useSong: async () => ({ song: '', own: false }),
    limits: async () => (auth.state === 'in' ? mockLimits() : []),
    auth: async () => ({ ...auth }),
    async signIn() {
      auth = { state: 'signing-in', message: '' };
      emit({ type: 'auth', auth });
      await wait(1800);
      auth = { state: 'in', message: '' };
      emit({ type: 'auth', auth });
      emit({ type: 'limits', limits: mockLimits() });
    },
    onEvent(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
