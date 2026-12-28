# How the pieces fit

Event Horizon is an Electron app with no build step. Edit a file, reopen the app, see the change.

```
src/main/       Node side: window, agent engine, saving to disk
src/preload.cjs The only door between the two sides (window.bridge)
src/renderer/   The page
  index.html, app.js, store.js, mock-bridge.js, theme.css
  space/        The 3D scene
  ui/           Title bar, chat panel, new-agent form, approvals
tools/shot.mjs  Takes a screenshot of any page in the renderer
```

The page loads libraries through an import map: `three`, `three/addons/…`, `marked`, `dompurify`.
The content policy blocks inline scripts, `eval`, and every network address except the app's own files.

## Data

```ts
type Status =
  | 'idle'     // waiting for a prompt, nothing new to show
  | 'working'  // a turn is running
  | 'needs'    // blocked on the user: see `pending`
  | 'done'     // finished a turn the user has not looked at yet
  | 'error';   // the last turn failed

interface Agent {
  id: string;
  name: string;            // user text, never trusted as HTML
  cwd: string;             // the agent's own folder
  status: Status;
  activity: string;        // short and human: "Editing essay.md". '' when quiet
  mode: 'default' | 'acceptEdits' | 'plan';
  model: string;           // '' means the account default
  createdAt: number;       // ms
  updatedAt: number;       // ms
  helpers: { id: string; name: string; status: 'working' | 'done' | 'error' }[]; // subagents, drawn as moons
  pending: Pending | null; // the oldest unanswered request
  pendingCount: number;
  turns: number;
}

type Pending =
  | { id: string; kind: 'permission'; tool: string; title: string; description: string;
      detail: string;       // the command, path or diff being approved. Plain text
      canAlways: boolean;   // may offer "Allow for this chat"
      careful: boolean }    // never focus Allow by default
  | { id: string; kind: 'question';
      questions: { question: string; header: string; multiSelect: boolean;
                   options: { label: string; description: string }[] }[] };

type Item =
  | { id: string; kind: 'user'; text: string; at: number }
  | { id: string; kind: 'assistant'; text: string; streaming: boolean; at: number } // markdown
  | { id: string; kind: 'tool'; tool: string; title: string; detail: string;
      status: 'running' | 'ok' | 'error'; output: string; at: number }
  | { id: string; kind: 'notice'; tone: 'info' | 'error'; text: string; at: number };
```

## Bridge (`window.bridge`)

`mock-bridge.js` implements the same thing with fake agents, for `npm run demo` and the harness pages.

```ts
list(): Promise<Agent[]>
transcript(id): Promise<Item[]>
create({ name, prompt, cwd?, mode?, model? }): Promise<Agent>  // no cwd: a folder is made in Documents/Event Horizon
send(id, text): Promise<void>        // while working, the message is queued for the agent
interrupt(id): Promise<void>
respond(id, pendingId, response): Promise<void>
  // permission: { allow: true, always?: boolean } | { allow: false, message?: string }
  // question:   { answers: Record<questionText, string> }   multi-select answers joined with ', '
rename(id, name): Promise<void>
setMode(id, mode): Promise<void>
markSeen(id): Promise<void>          // done -> idle
remove(id): Promise<void>            // takes it off the map. The folder and its files stay on disk
pickFolder(): Promise<string | null>
openFolder(id): Promise<void>
openLink(url): Promise<void>         // http(s) only, opens in the default browser
auth(): Promise<Auth>
signIn(): Promise<void>              // opens Claude's own login page in the browser. The app never sees a password
onEvent(cb): () => void
  // { type: 'agent', agent } | { type: 'removed', id } | { type: 'item', id, item }  (insert or replace by item.id)
  // { type: 'delta', id, itemId, text }  append to an assistant item
  // { type: 'auth', auth } | { type: 'open', id }  (a notification was clicked; handled in app.js)

type Auth = { state: 'checking' | 'in' | 'out' | 'signing-in'; message: string } // message: a problem to show, or ''
```

## Store (`store.js`)

```js
const store = createStore(bridge); await store.load();
store.agents            // Map<id, Agent>
store.items(id)         // Item[] (empty until loadTranscript resolves)
store.loadTranscript(id)
store.selected          // id | null
store.select(id | null)
store.auth              // Auth
store.subscribe(fn)     // fn({ type: 'agent' | 'removed' | 'item' | 'delta' | 'items' | 'select' | 'auth', id, ... }); returns unsubscribe
```

## Modules

```js
// space/index.js
createSpace({ container, onSelect(id | null), onCore() }) => {
  sync(agents: Agent[]),        // full list, cheap to call often
  focus(id | null),             // fly to an agent, or back to the whole map
  setInset(px),                 // width covered by the chat panel on the right; keep the subject centred in what is left
  dispose(),
}

// ui/index.js
createUI({ root, store, bridge }) => {
  openCreate(), closeCreate(),
  onInset(fn),                  // fn(px) whenever the panel opens, closes or resizes
}
```

`app.js` wires them: the scene and the panel only ever talk through the store.

## Look

Tokens live in `theme.css`. Status colours are the same in the scene and the panel, and status is never shown by colour alone.
