// Fake agents that behave like real ones, for `npm run demo` and the harness pages. Never talks to Claude.
import { EFFORTS, USUAL_EFFORT, nearestEffort } from './efforts.js';
import { readName } from './file-names.js';
import { drawPicture } from './mock-pictures.js';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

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

/** "+new line", "-old line", " kept line" or "…" */
function change(...lines) {
  const count = (kind) => lines.filter((line) => line[0] === kind).length;
  return { added: count('+'), removed: count('-'), lines: lines.map((line) => ({ kind: line[0], text: line.slice(1) })) };
}

const DRAFT_EDIT = change(
  ' # The flood of 1927',
  ' ',
  '-In 1927 there was a flood and it was very big and it changed a lot of things for many people.',
  '+The flood of 1927 decided who would own the delta for the next forty years.',
  ' ',
  ' ## Before the water',
  '…',
  ' The levees were built to a single height, whatever stood behind them.',
  '-It is important to note that this mattered.',
  '-In conclusion, the levees mattered a lot.',
  '+Behind the lowest one stood the poorest towns.',
  '+',
  '+> We knew by Friday. Nobody came until Tuesday.',
);
const SCRIPT_NEW = change(...Array.from({ length: 120 }, (_, n) => (n % 9 === 8 ? '+' : `+${'  '.repeat(n % 3)}rows.push({ trial: ${n + 1}, volume: ${(24 + (n % 7) / 10).toFixed(1)}, note: "measured at the lower edge of the curve" });`)));

const STEPS = [
  ['Read', 'Reading notes.md', 'notes.md', '42 lines'],
  ['WebSearch', 'Searching the web', 'tidal locking exoplanets', '8 results'],
  ['Edit', 'Editing draft.md', 'draft.md', 'The file draft.md has been updated successfully.', DRAFT_EDIT],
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

// What a helper does, one after the other.
const HELPER_STEPS = [
  ['Glob', 'Looking for *.html', '**/*.html', 'index.html\nabout.html\nwork/kites.html\nwork/harbour.html'],
  ['Read', 'Reading index.html', 'index.html', '212 lines'],
  ['Grep', 'Searching for "href="', 'href=', '37 matches in 4 files'],
  ['WebFetch', 'Reading a page', 'https://example.com/kites', '200 OK'],
  ['Read', 'Reading work/harbour.html', 'work/harbour.html', '148 lines'],
  ['WebFetch', 'Reading a page', 'https://example.com/old-press-page', '404 Not Found'],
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

// What was said in "Chem lab report" before Claude shortened it.
const EARLIER = [
  ['What does the rubric want in the abstract?', 'Four things, in this order: the aim, the method in one line, the **main result with its error**, and what it means.'],
  ['Can you check my numbers for trial 3?', 'Trial 3 is off by a factor of ten. You wrote 0.245 L where the lab sheet says 24.5 mL. With that fixed all four trials agree within 2 %.'],
  ['Which error should I use, the percent one or the standard deviation?', 'Use both, for different things:\n\n- The **standard deviation** shows how much your trials differ from each other\n- The **percent error** shows how far the average is from the accepted value'],
  ['Make a table of the trials', '| Trial | Volume (mL) | Molarity |\n|---|---:|---:|\n| 1 | 24.6 | 0.102 |\n| 2 | 24.4 | 0.103 |\n| 3 | 24.5 | 0.102 |\n| 4 | 24.7 | 0.101 |'],
  ['Is the discussion too long?', 'A little. The second paragraph repeats the result, so I would cut its first two sentences. The part about the naïve estimate is good, keep it.'],
  ['Add a sentence about the indicator', 'Done. It says that phenolphthalein turns pink just past the end point, so every volume is slightly too high.'],
];

export function createMockBridge({ count = 9, live = true, signedIn = true, speechState = 'missing' } = {}) {
  const listeners = new Set();
  const agents = new Map();
  const items = new Map();
  const earlier = new Map(); // id -> parts that older() has not given yet, the newest last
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
    const { status, activity } = agent;
    Object.assign(agent, changes, { updatedAt: Date.now() });
    keepTimes(agent, { status, activity });
    emit({ type: 'agent', agent });
  }

  function keepTimes(agent, before) {
    const busy = agent.status === 'working' && !agent.elsewhere;
    if (!busy) agent.busySince = agent.activitySince = 0;
    if (busy && before.status !== 'working') agent.busySince = Date.now();
    if (busy && (before.status !== 'working' || before.activity !== agent.activity)) agent.activitySince = Date.now();
    if (busy && agent.memory) agent.memory = { ...agent.memory, used: agent.memory.used + 900 };
  }

  function put(id, item) {
    const list = items.get(id);
    if (!list) return;
    const at = list.findIndex((other) => other.id === item.id);
    if (at < 0) list.push(item);
    else list[at] = item;
    emit({ type: 'item', id, item });
  }

  function seed(name, status, { used = 6 * MIN, ...extra } = {}) {
    const id = uid('agent');
    const now = Date.now();
    const usedAt = now - used;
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
      usedAt,
      busySince: status === 'working' && !extra.elsewhere ? now - 3.2 * MIN : 0,
      activitySince: status === 'working' && !extra.elsewhere ? now - 0.4 * MIN : 0,
      memory: { used: 40_000 + ((serial * 137_000) % 900_000), room: 967_000, shortens: true },
      helpers: [],
      pending: null,
      pendingCount: 0,
      turns: 1,
      ...extra,
    });
    items.set(id, [
      { id: uid('i'), kind: 'user', text: `Help me with this: ${name.toLowerCase()}.`, at: usedAt - 3 * MIN },
      { id: uid('i'), kind: 'tool', tool: 'Read', title: 'Reading notes.md', detail: 'notes.md', status: 'ok', output: '42 lines', at: usedAt - 2 * MIN },
      { id: uid('i'), kind: 'tool', tool: 'Edit', title: 'Editing draft.md', detail: 'draft.md', status: 'ok', output: 'The file draft.md has been updated successfully.', at: usedAt - MIN, change: DRAFT_EDIT },
      { id: uid('i'), kind: 'assistant', text: REPLY.join(''), streaming: false, at: usedAt },
    ]);
    return id;
  }

  const work = new Map(); // helper id -> what it has done so far

  function helper(name, minutes, prompt, steps = 3) {
    const id = uid('h');
    const startedAt = Date.now() - minutes * MIN;
    work.set(id, [
      { id: uid('i'), kind: 'user', by: 'Claude', text: prompt, at: startedAt },
      { id: uid('i'), kind: 'assistant', text: 'I start with every page there is, then I follow the links one by one.', streaming: false, at: startedAt },
      ...HELPER_STEPS.slice(0, steps).map(([tool, title, detail, output], n) => ({
        id: uid('i'), kind: 'tool', tool, title, detail, status: n === steps - 1 ? 'running' : 'ok', output: n === steps - 1 ? '' : output, at: startedAt,
      })),
    ]);
    return { id, name, kind: 'helper', status: 'working', activity: HELPER_STEPS[steps - 1][1], startedAt };
  }

  function command(name, minutes, line, output) {
    const id = uid('h');
    const startedAt = Date.now() - minutes * MIN;
    work.set(id, [{ id, kind: 'tool', tool: 'Bash', title: name, detail: line, status: 'running', output, at: startedAt }]);
    return { id, name, kind: 'command', status: 'working', activity: '', startedAt };
  }

  function patchHelper(id, helperId, changes) {
    const { helpers } = agents.get(id);
    patch(id, { helpers: helpers.map((entry) => (entry.id === helperId ? { ...entry, ...changes } : entry)) });
  }

  function putWork(id, helperId, item) {
    const list = work.get(helperId);
    const at = list.findIndex((other) => other.id === item.id);
    if (at < 0) list.push(item);
    else list[at] = item;
    emit({ type: 'helper', id, helperId, item });
  }

  /** What an agent says when its turn is over. */
  function quiet(agent, otherwise) {
    const on = agent.helpers.filter((entry) => entry.status === 'working');
    if (!on.length) return otherwise;
    return `Still running: ${on[0].name}${on.length > 1 ? ` and ${on.length - 1} more` : ''}`;
  }

  async function endHelper(id, helperId, changes) {
    for (const item of work.get(helperId)) if (item.status === 'running') putWork(id, helperId, { ...item, status: changes.status === 'done' ? 'ok' : 'error' });
    patchHelper(id, helperId, changes);
    const agent = agents.get(id);
    if (!['working', 'needs'].includes(agent.status)) patch(id, { activity: quiet(agent, agent.status === 'done' ? 'Finished' : '') });
    await wait(4000);
    if (agents.has(id)) patch(id, { helpers: agents.get(id).helpers.filter((entry) => entry.id !== helperId) });
  }

  /** The next step of a helper, or the next line a command prints. */
  function goOn(id, { id: helperId, kind }, n) {
    const list = work.get(helperId);
    const last = list.at(-1);
    if (kind === 'command') {
      const lines = last.output.trimEnd().split('\n').slice(-60);
      list[0] = { ...last, output: `${[...lines, `${new Date().toLocaleTimeString()}  GET /work/harbour.html  200`].join('\n')}\n` };
      return;
    }
    if (last.status === 'running') putWork(id, helperId, { ...last, status: 'ok', output: HELPER_STEPS.find((step) => step[1] === last.title)[3] });
    if (list.length > 30) {
      putWork(id, helperId, { id: uid('i'), kind: 'assistant', text: 'All links work, except the one to the **old press page**. It gives a 404.', streaming: false, at: Date.now() });
      endHelper(id, helperId, { status: 'done', activity: '' });
      return;
    }
    const [tool, title, detail] = HELPER_STEPS[n % HELPER_STEPS.length];
    putWork(id, helperId, { id: uid('i'), kind: 'tool', tool, title, detail, status: 'running', output: '', at: Date.now() });
    patchHelper(id, helperId, { activity: title });
  }

  const shortened = (at) => ({ id: uid('i'), kind: 'notice', tone: 'divider', text: 'Claude shortened the chat here and kept a summary', at });

  function addEarlier(id) {
    const day = 24 * 60 * MIN;
    const part = (at) =>
      [...EARLIER, ...EARLIER, ...EARLIER].flatMap(([question, answer], n) => [
        { id: uid('i'), kind: 'user', text: question, at: at + n * 9 * MIN },
        { id: uid('i'), kind: 'tool', tool: 'Read', title: 'Reading lab-report.md', detail: 'lab-report.md', status: 'ok', output: '88 lines', at: at + n * 9 * MIN },
        ...(n % 6 === 3 ? [{ id: uid('i'), kind: 'tool', tool: 'Write', title: 'Writing trials.js', detail: 'tools/trials.js', status: 'ok', output: 'File created successfully at: tools/trials.js', at: at + n * 9 * MIN, change: SCRIPT_NEW }] : []),
        { id: uid('i'), kind: 'assistant', text: answer, streaming: false, at: at + n * 9 * MIN + MIN },
      ]);
    const now = Date.now();
    earlier.set(id, [part(now - 6 * day), [shortened(now - 5 * day), ...part(now - 4 * day)]]);
    items.get(id).unshift(shortened(now - 3 * day));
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
    ['Portfolio site', 'working', { cwd: 'C:\\Users\\you\\Desktop\\portfolio', activity: 'Editing styles.css', helpers: [
      helper('Check links', 2.4, 'Go through every page of the site and check that each link still works. Tell me which ones do not, and on which page they are.'),
      command('Serve the site', 11, 'npx serve . --listen 5173', 'Serving!\n\n- Local:    http://localhost:5173\n- Network:  http://192.168.1.20:5173\n\n'),
    ] }],
    ['Chem lab report', 'done', { activity: 'Finished' }],
    ['Roblox karambit pass', 'working', { cwd: 'C:\\Users\\you\\Desktop\\petryk-game', activity: 'In the Claude app', elsewhere: 'busy' }],
    ['Karambit skins', 'needs', { cwd: 'C:\\Users\\you\\Desktop\\petryk-game', mode: 'plan', activity: 'Has a plan for you', pending: plan(), pendingCount: 1 }],
    ['NFL model tweaks', 'needs', { cwd: 'C:\\Users\\you\\Desktop\\nfl-algorithms', activity: 'Wants to run a command', pending: permission(), pendingCount: 1 }],
    ['Fix the lineup import', 'done', { cwd: 'C:\\Users\\you\\Desktop\\nfl-algorithms', activity: 'Still running: Test every season since 2010', helpers: [
      command('Test every season since 2010', 74, 'python -m backtest --from 2010 --to 2026 --workers 6', '2010  ok\n2011  ok\n2012  ok\n'),
    ] }],
    ['Read last season', 'idle', { cwd: 'C:\\Users\\you\\Desktop\\nfl-algorithms', used: 18 * MIN }],
    ['Discord bot', 'error', { activity: 'Stopped with an error' }],
    ['Summer budget', 'idle', { used: 3 * DAY }],
    ['Spanish flashcards', 'working', { activity: 'Writing deck-04.csv', helpers: [helper('Check accents', 0.5, 'Check the accents in every deck.', 2)] }],
    ['Trip to Kraków', 'idle', { used: DAY }],
    ['Resume rewrite', 'done', { activity: 'Finished' }],
    ['Physics problem set about rotating reference frames', 'working', { activity: 'Reading chapter-11.pdf' }],
    ['Guitar tab cleanup', 'idle', { used: 40 * DAY }],
  ];
  for (let n = 0; n < count; n++) {
    const [name, status, extra] = SEEDS[n % SEEDS.length];
    const id = seed(n < SEEDS.length ? name : `${name} ${Math.floor(n / SEEDS.length) + 1}`, status, structuredClone(extra ?? {}));
    if (name === 'Chem lab report') addEarlier(id);
  }

  for (const { id, name } of agents.values()) if (name === 'Karambit skins') drafts.set(id, { text: 'Can you also make a gold one', pictures: [], files: [] });

  /** One chat has pictures: two that were sent, and what the agent looked at. Drawn when it is first opened. */
  let drawn = false;
  function addPictures(id) {
    if (drawn || agents.get(id)?.name !== 'Portfolio site') return;
    drawn = true;
    const at = Date.now() - 5 * MIN;
    const look = (n, title, detail, pictures) => ({ id: uid('i'), kind: 'tool', tool: detail ? 'Read' : 'mcp__browser__screenshot', title, detail, status: 'ok', output: '', pictures, at: at + n });
    items.get(id).push(
      { id: uid('i'), kind: 'user', text: 'The cards look cramped on my phone. Can you make them like the second picture?', pictures: [drawPicture(0, 'phone.png', [720, 1480]), drawPicture(1, 'idea.png')], files: [{ id: 'file-brand', path: 'C:\\Users\\you\\Downloads\\Brand guide.pdf', name: 'Brand guide.pdf', folder: false, size: 1_840_000 }], at },
      look(1, 'Reading hero.png', 'images\\hero.png', [drawPicture(2, 'hero.png', [2400, 900])]),
      ...Array.from({ length: 11 }, (_, n) => look(n + 2, 'Using browser: screenshot', '', [drawPicture(n + 3)])),
      { id: uid('i'), kind: 'assistant', text: 'The cards now have room to breathe. On a phone they stack, with 16 pixels between them.', streaming: false, at: at + 20 },
    );
  }

  /** What Claude still knows word for word. */
  const sinceShortened = (id) => {
    const list = items.get(id) ?? [];
    return list.slice(list.findLastIndex((item) => item.tone === 'divider') + 1);
  };

  function takenBack(id, itemId) {
    const list = items.get(id);
    const at = list.findIndex((item) => item.id === itemId);
    const gone = list.slice(at);
    return { at, gone, edits: gone.filter((item) => item.change) };
  }

  const added = new Map(); // id -> a picture or file from the message box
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
    patch(id, { usedAt: Date.now() });
  }

  async function turn(id, { ask = false } = {}) {
    const run = Symbol('turn');
    runs.set(id, run);
    const alive = () => runs.get(id) === run && agents.has(id);
    patch(id, { status: 'working', activity: 'Thinking' });
    await wait(900);
    for (const [tool, title, detail, output, edit] of STEPS.slice(0, 3)) {
      if (!alive()) return;
      const item = { id: uid('i'), kind: 'tool', tool, title, detail, status: 'running', output: '', at: Date.now() };
      put(id, item);
      patch(id, { activity: title });
      await wait(1400);
      if (!alive()) return;
      put(id, { ...item, status: 'ok', output, ...(edit && { change: edit }) });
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
    patch(id, { status: 'done', activity: quiet(agents.get(id), 'Finished'), turns: agents.get(id).turns + 1, memory: agents.get(id).memory ?? { used: 38_000, room: 967_000, shortens: true } });
  }

  if (live) {
    let n = 0;
    setInterval(() => {
      const working = [...agents.values()].filter((agent) => agent.status === 'working' && !agent.elsewhere && !runs.has(agent.id));
      const agent = working[n % Math.max(1, working.length)];
      if (agent) patch(agent.id, { activity: STEPS[n % STEPS.length][1] });
      for (const { id, helpers } of agents.values()) for (const entry of helpers) if (entry.status === 'working') goOn(id, entry, n);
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
    async older(id) {
      await wait(500);
      const parts = earlier.get(id) ?? [];
      const part = parts.pop() ?? [];
      items.get(id)?.unshift(...part);
      return { items: structuredClone(part), more: parts.length > 0 };
    },
    watch: async () => {},
    async create({ name = '', prompt = '', cwd, mode = 'default', model = '', effort = USUAL_EFFORT }) {
      const id = seed(name || prompt.slice(0, 32) || 'New agent', 'idle', { mode, model, effort, turns: 0, canOpen: false, memory: null, usedAt: prompt ? Date.now() : 0 });
      if (cwd) agents.get(id).cwd = cwd;
      items.set(id, []);
      emit({ type: 'agent', agent: agents.get(id) });
      if (prompt) {
        put(id, { id: uid('i'), kind: 'user', text: prompt, at: Date.now() });
        turn(id, { ask: true });
      }
      return structuredClone(agents.get(id));
    },
    async send(id, text, pictures, files) {
      put(id, { id: uid('i'), kind: 'user', text, pictures: kept(pictures), files: kept(files), at: Date.now() });
      patch(id, { usedAt: Date.now() });
      if (!runs.has(id)) turn(id);
    },
    prepare: async () => {},
    draft: async (id) => structuredClone(drafts.get(id) ?? { text: '', pictures: [], files: [] }),
    saveDraft: async (id, { text, pictures, files }) => void drafts.set(id, { text, pictures: kept(pictures), files: kept(files) }),
    async addPicture(_id, { name, data }) {
      const { width, height } = await createImageBitmap(new Blob([data]));
      const picture = { id: `${uid('picture')}.png`, name, width, height, url: URL.createObjectURL(new Blob([data])) };
      added.set(picture.id, picture);
      return picture;
    },
    removePicture: async () => {},
    async addFile(_id, { name, size, type }) {
      const folder = size === 0 && type === '';
      const file = { id: `file-${name}`, path: `C:\\Users\\you\\Downloads\\${name}`, name, folder, ...(!folder && { size }) };
      added.set(file.id, file);
      return file;
    },
    removeFile: async () => {},
    places: async (id) => sinceShortened(id).filter((item) => item.kind === 'user').map((item) => item.id),
    async lookBack(id, itemId) {
      await wait(700);
      const { gone, edits } = takenBack(id, itemId);
      const count = (kind) => gone.filter((item) => item.kind === kind).length;
      const sum = (what) => edits.reduce((total, item) => total + item.change[what], 0);
      const names = [...new Set(edits.map((item) => item.detail))];
      return {
        messages: count('user'), steps: count('tool'), edits: edits.length > 0, first: items.get(id)[0].id === itemId, shared: false, held: false,
        files: names.length ? { names, added: sum('removed'), removed: sum('added'), missed: 0 } : null, unsure: false,
      };
    },
    async goBack(id, itemId, { files }) {
      await wait(900);
      const { at, gone, edits } = takenBack(id, itemId);
      items.get(id).splice(at);
      const say = (item) => put(id, { id: uid('i'), kind: 'notice', tone: 'info', at: Date.now(), ...item });
      const undone = files && edits.length > 0;
      say({ text: `You went back to an earlier message. Claude no longer knows what came after it.${edits.length && !undone ? ' The files stay as they are now.' : ''}` });
      if (undone) say({ text: `${edits[0].detail} is as it was before “${gone[0].text.slice(0, 40)}”.`, other: `You put ${edits[0].detail} back.`, copies: uid('copies'), back: false });
      patch(id, { status: 'idle', activity: '' });
      emit({ type: 'history', id });
      const { text, pictures = [], files: attached = [] } = gone[0];
      for (const one of [...pictures, ...attached]) added.set(one.id, one);
      return { text, pictures, files: attached };
    },
    async putBack(id, itemId) {
      await wait(400);
      const item = items.get(id).find((other) => other.id === itemId);
      put(id, { ...item, back: !item.back, text: item.other, other: item.text });
    },
    async interrupt(id) {
      runs.delete(id);
      put(id, { id: uid('i'), kind: 'notice', tone: 'info', text: 'You stopped this turn.', at: Date.now() });
      patch(id, { status: 'idle', activity: quiet(agents.get(id), ''), pending: null, pendingCount: 0 });
    },
    async helper(id, helperId) {
      await wait(120);
      if (!agents.get(id)?.helpers.some((entry) => entry.id === helperId)) throw new Error('It is done, and its steps are no longer kept.');
      return structuredClone(work.get(helperId));
    },
    async stopHelper(id, helperId) {
      await wait(400);
      const { name } = agents.get(id).helpers.find((entry) => entry.id === helperId);
      put(id, { id: uid('i'), kind: 'notice', tone: 'info', text: `You stopped "${name}".`, at: Date.now() });
      endHelper(id, helperId, { status: 'error', activity: 'Stopped' });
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
    hidden: async () => [...hidden.values()].map(({ id, name, cwd, usedAt }) => ({ id, name, cwd, usedAt })),
    async unhide(id) {
      agents.set(id, hidden.get(id));
      hidden.delete(id);
      emit({ type: 'agent', agent: agents.get(id) });
      emit({ type: 'hidden' });
    },
    async markSeen(id) {
      if (agents.get(id)?.status === 'done') patch(id, { status: 'idle', activity: quiet(agents.get(id), '') });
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
    findFiles: async (id, names) =>
      names.map((name) => {
        const { path } = readName(name) ?? {};
        if (!path || !/\.(md|js|html|png|pdf|luau)$/.test(path)) return null;
        return { path: /^[A-Z]:/.test(path) ? path : `C:\\Users\\you\\Documents\\${agents.get(id).name}\\${path}`, folder: false };
      }),
    openFile: async () => {},
    fileMenu: async () => {},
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
