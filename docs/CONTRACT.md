# How the pieces fit

AI Mission Control is an Electron app with no build step. Edit a file, reopen the app, see the change.

```
src/main/       Node side: window, agent engine, saving to disk
  chats.js      Claude Code's own chats on this PC: list, read, rename, which are open, hand over to the Claude app
  claude-app.js What the Claude app says about its chats: titles, archived, older copies
  history.js    Turns one of those into Items
  commands.js   Claude's "/" commands: which ones to offer, and what to make of their answers
  quiet.js      Asks Claude Code something without sending a message
  limits.js     How much of the Claude plan is used, and when to ask for it
  pictures.js   Pictures in the chats: checks them, keeps them once, one folder per agent
  attached.js   Files and folders that go along with a message: where they are, how Claude hears of them, what it may read
  open-file.js  Finds the files Claude writes about, and opens them without ever running one
  context-menu.js  What a right-click offers in text fields, on selected text, on links and on names of files
  rewind.js     Going back to an earlier message: which ones, and what happened to files since then
  copies.js     Files as they were right before they were changed back, one folder per agent
  notices.js    Notifications, one at a time, so a click opens the right chat
  window-state.js  Where the window was and how big, kept in window.json in the data folder
  zoom.js       Makes the text and controls larger with the browser's own zoom, as far as the window has room
  helpers.js    What works beside a conversation: subagents and background commands
  changes.js    What an edit did to a file, line by line
  older.js      What was said before Claude Code shortened a chat, from its file
  waiting.js    What to say while Claude's servers do not answer
  recover.js    Loads the page again when it crashes
src/preload.cjs The only door between the two sides (window.bridge)
src/renderer/   The page
  index.html, app.js, store.js, mock-bridge.js, theme.css
  space/        The 3D scene
  ui/           Title bar, chat panel, new-agent form, approvals
    quick.js    Ctrl+K: finds a chat by a few letters. Which ones fit and in what order is in quick-rank.js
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
  activity: string;        // short and human: "Editing essay.md". '' when quiet. When the turn is over but a helper still
                           // works: "Still running: <name>". Claude then goes on by itself when that is done
  elsewhere: '' | 'busy' | 'waiting'; // the Claude app has it in use, so nothing can be sent or stopped from here.
                           // status is then 'working' or 'needs', with pending null
  canOpen: boolean;        // there is a saved chat, so openInClaude can work
  mode: Mode;
  model: string;           // a Model.value. '' means the account default
  effort: Effort;          // always a level, also while the model has none to choose from
  createdAt: number;       // ms
  updatedAt: number;       // ms. Nearly every change moves it
  usedAt: number;          // ms, when you or Claude last said something in it, here or in the Claude app. 0: nobody has yet
  busySince: number;       // ms, when this turn began. 0 when it is not working here
  activitySince: number;   // ms, when `activity` began. 0 as well then
  memory: Memory | null;   // how full Claude's memory of the chat is. null until its first reply here
  helpers: Helper[];       // drawn as moons. Finished ones stay for a few seconds
  pending: Pending | null; // the oldest unanswered request
  pendingCount: number;
  turns: number;
}

interface Helper {         // works beside the conversation
  id: string;              // the SDK's task_id
  name: string;
  kind: 'helper' | 'command'; // a subagent, or a command left running in the background. One the turn waits for is not listed
  status: 'working' | 'done' | 'error';
  activity: string;        // "Reading notes.md". '' when not known
  startedAt: number;       // ms
}

interface Memory {
  used: number;            // tokens of the chat that Claude has in mind
  room: number;            // how many there can be. It can be a little over that
  shortens: boolean;       // at `room` Claude shortens the older part to a summary by itself
}

type Mode = 'default' | 'acceptEdits' | 'auto' | 'plan'; // auto: Claude Code judges each step itself and only asks when unsure

type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

interface Model {
  value: string;           // '' is the account default and always comes first
  id: string;              // its full name, as the Claude app saves it: "claude-sonnet-5-6". Only the engine needs it
  name: string;            // "Default (Opus 5.6)", "Sonnet 5.6"
  description: string;     // "Most efficient for simpler tasks"
  efforts: Effort[];       // levels it accepts. Empty: no effort control
  auto: boolean;           // it can run in auto
  older: boolean;          // keep these behind the current ones
}

interface Command {        // something "/" can do
  name: string;            // without the "/"
  description: string;     // one sentence. It can come from a skill, so it is never trusted as HTML
  hint: string;            // what to write after it: "[name]". '' when nothing
  aliases: string[];       // other names for the same
}

interface Limit {          // one limit of the Claude plan
  id: string;              // 'five_hour', 'seven_day', or another one, for example for a single model
  name: string;            // "5-hour", "Weekly", "Weekly, Fable"
  percent: number;         // 0 to 100. Only 100 when it is reached
  resetsAt: number;        // ms, or 0 when not known. Once that is past, percent is out of date and counts as 0
  at: number;              // ms, when Claude said so
}

interface Removal {        // what deleting an agent would take with it
  folder: string;          // its full path
  made: boolean;           // the app made this folder, so it can be deleted too
  shared: boolean;         // another agent works in it, so it has to stay
  files: number;           // how many files are in it. Counting stops at 1000
  claude: boolean;         // the Claude app uses this chat too
}

type Pending =
  | { id: string; kind: 'permission'; tool: string; title: string; description: string;
      detail: string;       // the command, path or diff being approved. Plain text
      canAlways: boolean;   // may offer "Allow for this chat"
      careful: boolean;     // never focus Allow by default
      plan?: string;        // only for a plan to approve: the plan itself, markdown
      next?: Mode }         // and the mode to suggest for carrying it out: what the chat was on before Plan, or auto
  | { id: string; kind: 'question';
      questions: { question: string; header: string; multiSelect: boolean;
                   options: { label: string; description: string }[] }[] };

type Item =
  | { id: string; kind: 'user'; text: string; pictures?: Picture[]; files?: File[]; at: number; by?: string }
      // by: who asked, when it was not the user. text is '' when only pictures or files were sent
  | { id: string; kind: 'assistant'; text: string; streaming: boolean; at: number } // markdown
  | { id: string; kind: 'tool'; tool: string; title: string; detail: string;
      status: 'running' | 'ok' | 'error'; output: string; at: number;
      pictures?: Picture[];    // the ones Claude looked at
      change?: Change }        // it edits a file
  | { id: string; kind: 'notice'; tone: 'info' | 'error' | 'divider'; text: string; at: number; // divider: a line across the chat
      copies?: string;         // it tells of files that were changed back, and putBack can swap that
      back?: boolean;          // they have been put back, so the next swap undoes them again
      other?: string }         // what `text` becomes then

interface Picture {        // shown from /picture/<agentId>/<id>
  id: string;              // made from what is in it, plus .png, .jpg, .gif or .webp
  name: string;            // the file's name, or '' when it has none
  width: number;           // pixels, so there can be room for it before it has loaded
  height: number;
}

interface File {           // a file or folder that went along with a message
  id: string;              // made from its path
  path: string;
  name: string;
  folder: boolean;
  size?: number;           // bytes when it was sent. Not known in chats read from Claude Code's own files
}

interface Change {
  added: number;           // lines. True for the whole change, also when `lines` is cut
  removed: number;
  lines: { kind: ' ' | '+' | '-' | '…'; text: string }[]; // '…' stands for lines that are left out
}
```

While a step runs, `change` is what Claude asked for. With the result it becomes what was really done, and when the step
failed it goes away. The SDK leaves that part of a result out of saved chats, so `older.js` takes it from the file.

## Bridge (`window.bridge`)

`mock-bridge.js` implements the same thing with fake agents, for `npm run demo` and the harness pages.

```ts
list(): Promise<Agent[]>
transcript(id): Promise<Item[]>
older(id): Promise<{ items: Item[]; more: boolean }>
  // the part before what has been shown so far, which transcript() then has too. more: there can be more before that
watch(id | null): Promise<void>      // the agent on screen. What is said in its chat elsewhere then arrives as items
create({ name?, prompt?, cwd?, mode?, model?, effort? }): Promise<Agent>
  // no cwd: a folder is made in Documents/AI Mission Control. No name: the first message names the agent and its folder
send(id, text, pictures?: string[], files?: string[]): Promise<void>
  // while working, the message is queued for the agent. Rejects while `elsewhere` is set. pictures are ids from addPicture and
  // files from addFile, at most 20 of each, and text may be '' when there is one. Rejects when a file is gone
prepare(id): Promise<void>
  // a message for this agent is being written, so Claude can start already. Nothing is sent, and it does nothing when Claude
  // is running or something has to be asked first
findFiles(id, names: string[]): Promise<({ path, folder: boolean } | null)[]>
  // Which of these are files or folders: in the agent's folder, or anywhere when the path is in full. At most 200. A name can end
  // with a line: "src/app.js:12"
openFile(id, name): Promise<void>    // the name as it was written. Rejects when there is no such file
fileMenu(id, name, { x, y, selected }): Promise<void> // the menu for a right click on it
addPicture(id, { name, data: ArrayBuffer }): Promise<Picture> // for the next message. PNG, JPEG, GIF or WebP
removePicture(id, pictureId): Promise<void> // one that was not sent after all
addFile(id, file): Promise<File>     // for the next message. file is what the browser gives for one that was dropped, pasted or chosen
removeFile(id, fileId): Promise<void> // one that was not sent after all
draft(id): Promise<Draft>            // what was written in this chat and not sent. It goes when the chat is deleted, not when it is hidden
saveDraft(id, { text, pictures: string[], files: string[] }): Promise<void> // send() clears it by itself, and leaves it when sending fails
places(id): Promise<string[]>        // the user items Claude can go back to. None while it is at work, here or in the Claude app
lookBack(id, itemId): Promise<LookBack> // what going back there would do. Nothing changes
goBack(id, itemId, { files: boolean }): Promise<Draft>
  // Claude forgets this message and what came after it, and with files: true its file changes are undone. Resolves with what
  // was in the message, after { type: 'history' }. When it rejects, the chat is as before, and so are
  // the files, unless the reason names ones that could not be put back
putBack(id, itemId): Promise<void>   // for a notice with `copies`: swaps the files for what was in them. Again swaps them back
interrupt(id): Promise<void>         // ends the turn. What runs in the background goes on
helper(id, helperId): Promise<Item[]>
  // What a helper has done so far, starting with what Claude asked it to do. Only the newest 200 are held, and none
  // once it has left `helpers`. A command is one tool item with what it has printed so far: ask again for more
stopHelper(id, helperId): Promise<void> // ends one helper or background command. Everything else goes on
respond(id, pendingId, response): Promise<void>
  // permission: { allow: true, always?: boolean } | { allow: false, message?: string }
  // a plan:     { allow: true, mode?: Mode } goes on in that mode, or in `next`. With allow: false it stays in plan
  // question:   { answers: Record<questionText, string> }   multi-select answers joined with ', '
rename(id, name): Promise<void>
setMode(id, mode): Promise<void>     // from the next step on. Rejects when the model has no auto
models(): Promise<Model[]>           // only the default until the user is signed in; ask again on { type: 'models' }
setModel(id, model): Promise<void>   // from the next reply on. Without the current effort level it gets the next lower one
setEffort(id, effort): Promise<void> // from the next reply on
markSeen(id): Promise<void>          // done -> idle
hide(id): Promise<void>              // off the map ({ type: 'removed' }), the chat stays. Rejects while anything still runs
hidden(): Promise<{ id, name, cwd, usedAt }[]> // ask again on { type: 'hidden' }
unhide(id): Promise<void>
removal(id): Promise<Removal>        // ask before showing the confirmation
remove(id, { folder: boolean }): Promise<void>
  // Deletes the chat, Claude's memory of it and, with folder: true, the folder the app made. All of it goes to the
  // Recycle Bin. A folder the user chose is never deleted. Can take a few seconds. If the folder cannot be deleted
  // it rejects and nothing is removed.
pickFolder(): Promise<string | null>
openFolder(id): Promise<void>
openInClaude(id): Promise<void>      // shows the same chat in the Claude app. Rejects with a sentence for the user
openLink(url): Promise<void>         // http(s) only, opens in the default browser
commands(id): Promise<Command[]>      // what "/" can do in this chat's folder. Rejects when Claude Code cannot say
limits(): Promise<Limit[]>           // empty when not known, so also when signed out. New ones arrive as { type: 'limits', limits }
linkMenu(url, { x, y, selected }): Promise<void> // the right-click menu of a link, at a point of the page. http(s) only
auth(): Promise<Auth>
signIn(): Promise<void>              // opens Claude's own login page in the browser. The app never sees a password
speech(): Promise<Speech>            // the speech-to-text model for dictation. It runs on this PC
speechDownload(): Promise<void>      // starts the one-time download, or does nothing if it is there or on its way
speechCancel(): Promise<void>
music(): Promise<Music>
pickSong(): Promise<Music | null>    // asks the user for a file and switches to it. null when they cancel
useSong(own: boolean): Promise<Music> // the user's song or the app's own
onEvent(cb): () => void
  // { type: 'agent', agent } | { type: 'removed', id } | { type: 'item', id, item }  (insert or replace by item.id)
  // { type: 'delta', id, itemId, text }  append to an assistant item
  // { type: 'helper', id, helperId, item }  the same as 'item', for what a helper does
  // { type: 'speech', speech } | { type: 'models' }  the list changed | { type: 'hidden' }  the hidden chats changed | { type: 'limits', limits } | { type: 'history', id }  ask for the transcript again | { type: 'auth', auth } | { type: 'open', id }  (a notification was clicked; handled in app.js)
  // { type: 'away', away }  the window was closed to the tray, or came back. The music stops, the sounds of the agents do not
  // { type: 'zoom', percent, full }  the user changed the zoom. full: they want more, but the window has no room for it

interface Draft { text: string; pictures: Picture[]; files: File[] }

interface LookBack {
  messages: number;        // how many of the user's messages go, this one too
  steps: number;           // and steps
  first: boolean;          // nothing comes before it, so Claude starts a new chat
  shared: boolean;         // the Claude app has this chat too
  held: boolean;           // and has it open, so going back makes this one a chat of its own
  edits: boolean;          // Claude did something since then that can have changed files
  files: null | {          // null: there are no copies from then, or it could not be checked (`unsure`)
    names: string[];       // the files that would change, without the agent's folder
    added: number;         // lines that would come back
    removed: number;       // and go
    missed: number;        // files Claude could not copy, so they stay
  };
  unsure: boolean;
}

interface Speech {
  state: 'missing' | 'downloading' | 'ready' | 'failed';
  progress: number;        // 0 to 1 while downloading
  size: number;            // bytes to download in total
  message: string;         // why it failed, or ''
}
// Once ready, the page reads the model from /speech/<file>. It never goes online itself.

interface Music {
  song: string;            // name of the user's own song, or ''
  own: boolean;            // it plays instead of the app's music
}
// The page plays /music/theme.ogg or /music/song. Volume and mute stay in the page.
// The sounds of the agents are worked out in the page (ui/sounds*.js) and are independent of both.

type Auth = { state: 'checking' | 'in' | 'out' | 'signing-in'; message: string } // message: a problem to show, or ''
```

## Pictures

They are kept in `pictures/<agentId>/` in the app's data folder and named after their content, so the same one is there once.

- The page gets a picture ready before it hands it over (`fit-picture.js`): at most 2576 pixels on the long side, which is
  what newer models look at (older ones shrink it to 1568 themselves), and about 2 MB, because all of them go along again with
  every later message. The API refuses more than 8000 pixels or 10 MB. Photos lose their camera notes, which can say where
  they were taken.
- Pictures from Claude Code's own files, sent or looked at, are saved from there while the chat is read (`keep` in
  `itemsFromRows`). The file is written in the background, and `/picture/` waits for it.
- They go to the Recycle Bin with their chat. Of an imported chat that is off the map they are deleted when the app starts,
  because Claude Code has its own copy, except the ones in a message that was not sent.

## Files

Any other file or folder goes along with a message as its path, because Claude Code runs on the same PC.

- Only `preload.cjs` can tell where a file is, from the file itself (`webUtils.getPathForFile`), and hands that to the main
  process. The page cannot name a path. When sending it names ids, and only of files that were added in that chat.
- One without a place, dragged out of a web page for example, is kept as a copy in `files/<agentId>/` in the app's data
  folder, up to 100 MB. So is one from Windows' temporary folder, which is cleared again. Copies are marked as from the
  internet and go to the Recycle Bin with their chat. The user's own files are never touched.
- The message ends with `Attached files:` and a line `@"path"` for each. `history.js` takes that apart again, so the chat shows
  tiles instead. Claude Code puts what such a file says next to the message. It passes over Word files, archives, names
  with a `#`, and all of them while it works: then Claude reads them itself. Beyond 100 kB in one message the `@` is left
  out, because it would fill the chat, and Claude reads what it needs.
- In Manual, Claude does not ask before it reads these files (Read, Grep and Glob), only in that chat and only exactly
  those or what is inside those folders, wherever links lead. Changing them, and commands that read them, are asked about.

Names of files in replies (inline code, and links that do not lead to the web), in steps and on the tiles open with a click.

- The page asks which ones are really there (`file-links.js`): once for all the names that came onto the page together, never
  while a reply is still coming in, and again when the chat is opened again.
- `open-file.js` decides everything again when one is opened. Nothing is ever run: only a list of kinds goes to its usual
  program, other text opens in VS Code (at its line) or else Notepad, and the rest is only shown in its folder. Links are
  followed first, so the kind is that of the real file. Paths to other computers are not even looked at, because asking a
  server for a file tells it who is asking.
- Tests set `globalThis.startProgram` in the main process, so they never start an editor.

## Chats that the Claude app uses too

Claude Code keeps every chat in `~/.claude/projects`. The engine reads those through the SDK and never writes to the files itself.

- `imported` agents came from there. Their transcript is read from that file each time and not copied to the app's data.
- Claude Code shortens a long chat: it puts a summary in place of what was said, and the SDK only returns what came
  after. The rest is still in the file. `older.js` finds the places where that happened and reads one stretch at a time,
  when the page asks. The SDK then works out which of those lines are the conversation, as it does for the newest part.
- `shared` agents are imported, or were opened in the Claude app from here. Before each message the engine asks
  `claude agents --json` whether the chat is busy, and adds what was said elsewhere since `syncedAt`. That list has our own
  processes too. The quiet ones are left out by the `entrypoint` in `~/.claude/sessions/<pid>.json`.
- If something was said elsewhere, the process open here is closed: it has not heard it, and going on would drop it.
  The Claude app does the same on its side when a chat changed while it was quiet there.
- `claude-app.js` reads the Claude app's own list. It is not an official interface: it is never written to, and when it
  cannot be read the map shows every chat. From it come the titles, the dates, what was archived, and `priorCliSessionIds`:
  going back to an earlier message there starts a new file, and the old one is only a leftover copy.
- Side chats (`spawnedFrom.btw`) are left out, as in the app's own list, until they are moved out there (`lineageDetached`).
- `usedAt` is the time of the newest thing you or Claude said, read from the end of the chat's file (`lastSaid` in `older.js`). The
  file's own date is no good for that: a new title or setting, or only opening the chat, changes it too.
- A chat leaves the map when it is archived there, or was `listed` there and no longer is. Never seen there (made in a
  terminal, say) means it stays.
- `mode`, `model` and `effort` follow the Claude app whenever they change there (`appMode`, `appModel` and `appEffort` are
  the last ones seen), so whichever app it was changed in last counts. The app is not told about a change made here.
  Without anything from there it is manual, the account's default model and medium.
- The names of the modes are the Claude app's. Its "Bypass permissions", which has to be turned on in its settings, is not
  offered here, and a chat that is on it there stays as it was here.
- Changes are noticed by watching `projects` and `sessions` in `~/.claude`. Those files only say when to look; what
  they mean always comes from the SDK or the command.
- The Claude app can write its own title back over a new name, so `oldTitle` is ignored after a rename here.

## Going back to an earlier message

- A message is sent with the id of its item, and Claude Code uses that for the row in its file. Messages of older versions are
  found by their words and time. What the page may offer always comes from that file (`placesIn`).
- The chat goes on in the same file: the next process is started with `resume` and `resumeSessionAt`, the last row Claude still
  knows. The file only leaves the old way when that message is written, and keeps the old one. Until then the agent remembers it
  (`rewound`, saved too), and `leftOf` cuts what is read from the file. If the Claude app went on with the old way meanwhile,
  that counts, and the chat says so.
- The Claude app keeps a chat open for 30 minutes after it was last used there. While it does, it only reads what was said
  elsewhere if that follows on from the last message it knows. After going back it does not. And each process notes in the file
  where the chat stands when it closes, so the old way would come back once the app lets go. So when the chat is open there
  (`held`), the next message starts a copy (`forkSession`, with `rewound.apart` as the id of the old one), and the two part as
  after `/clear`. The Claude app does the same when you go back there. Without going back, both can go on with the same file.
- Before the first message there is nothing to resume at. Then the next message starts a new session, and a chat that the
  Claude app has too parts from it as after `/clear`.
- Not possible: messages from before Claude shortened the chat, the first one after a summary if that comes right before it
  (what Claude kept word for word would stay), messages read in the middle of a turn, and `/clear` and `/compact` themselves.
- Files are undone by Claude Code (`enableFileCheckpointing`, `rewindFiles`), through the open process or a silent one with
  `persistSession: false`, which leaves the chat's file alone. It knows the files Claude edited itself: not what commands
  changed, nor new files made by a helper.
- `copies.js` first copies what is in those files to `undone/<agentId>/<time>/` in the data folder. If undoing fails, they are
  put back. `putBack` swaps the two states, so nothing is lost either way. They go after 30 days, or with the chat.
- Nothing else can happen in the chat meanwhile (`rewinding`), and the app waits for it before it closes.

## Commands

- The list comes from the chat's own process, or else from one that is only opened to ask. It is remembered per folder,
  because a project can have its own commands. Like in a chat, those only count when the folder is trusted.
- `commands.js` leaves out what cannot work here: commands that need Claude Code's own screen, and ones that change something
  this app has a control for. The engine refuses `/model`, `/effort` and `/rename`, since the panel would not notice.
- A command that Claude Code answers by itself comes with `local_command_source`. That answer becomes an assistant Item. When
  the command failed or does not exist outside a terminal, it becomes a notice.
- After `/clear` Claude goes on in a new chat, with a new session id. The agent keeps both ids, so deleting takes both. If the
  Claude app used the old one too, the agent is only ours from then on: `leftInClaude` says that the old part is still there.
  What the Claude app then does with the old chat no longer changes this one.

## Claude limits

- The numbers come from the SDK's usage call, which it calls experimental. `limits.js` is the only place that knows it, and an
  answer that looks different means "not known": then the title bar shows nothing.
- Asking takes a chat that is open anyway, or starts Claude Code for a moment. No message is sent. It asks at the start, when a
  turn ends (in the Claude app too), when the window gets the focus, when a limit resets, and every five minutes. At most once
  a minute, and not while the window is out of sight.
- A chat that runs here hears about the 5-hour and the weekly limit by itself, and that is used right away.

## Store (`store.js`)

```js
const store = createStore(bridge); await store.load();
store.agents            // Map<id, Agent>
store.items(id)         // Item[] (empty until loadTranscript resolves)
store.loadTranscript(id)
store.hasOlder(id)      // there can be more before items(id)
store.loadOlder(id)     // puts the part before in front and resolves with hasOlder. { type: 'older', items } comes first
store.selected          // id | null
store.select(id | null, helperId?) // with a helperId its steps are shown over the conversation, without one the conversation
store.helper            // the Helper to show, or null. It stays when it leaves Agent.helpers, until something else is selected
store.helperItems       // Item[] (empty until loadHelper resolves)
store.loadHelper()
store.auth              // Auth
store.subscribe(fn)     // fn({ type: 'agent' | 'removed' | 'item' | 'delta' | 'items' | 'older' | 'select' | 'auth' |
                        //      'helper' | 'helper-item' | 'helper-items', id, ... }); returns unsubscribe
```

## Modules

```js
// space/index.js. Agents with the same cwd form one system (systems.js); layout.js numbers the places and the seats around them
createSpace({ container, onSelect(id | null, helperId?), onCore() }) => { // with a helperId a moon was clicked
  sync(agents: Agent[]),        // full list, cheap to call often
  focus(id | null),             // fly to an agent, or back to the whole map
  setInset(px),                 // width covered by the chat panel on the right; keep the subject centred in what is left
  setCorner(width, height),     // what the sound control covers at the bottom left; names keep clear of it
  setResting(on),               // about 24 pictures a second instead of the display's own rate, with everything where it would have been
  dispose(),
}

// ui/index.js
createUI({ root, store, bridge }) => {
  openCreate(), closeCreate(),
  onInset(fn),                  // fn(px) whenever the panel opens, closes or resizes
  onCorner(fn),                 // fn(width, height) of what the sound control covers, from the bottom left of the window
  onRest(fn),                   // fn(resting): the switch is on (`rest.js`) and another app has the focus
}
```

`app.js` wires them: the scene and the panel only ever talk through the store.

## Look

The page is never smaller than 600 by 400 CSS pixels: the smallest window at 150%. `ui/tight.css` keeps everything within reach there.

Tokens live in `theme.css`. Status colours are the same in the scene and the panel, and status is never shown by colour alone.

Names on the map are whole, on two lines when they are long. `space/labels.js` only shortens them where it is crowded: a label says
less at once, and more only after there has been room for that for a moment, so nothing flickers.
