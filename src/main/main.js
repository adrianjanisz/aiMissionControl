import { getSessionInfo, getSessionMessages, listSessions, query, renameSession } from '@anthropic-ai/claude-agent-sdk';
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, nativeTheme, screen, session, shell, Tray } from 'electron';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { MOST_FILES } from '../renderer/file-kinds.js';
import { MOST } from '../renderer/picture-kinds.js';
import { awaitsHelpers, stillRuns } from '../renderer/ui/words.js';
import { Attached } from './attached.js';
import { ClaudeChats } from './chats.js';
import { ClaudeApp } from './claude-app.js';
import { Account, agentEnv, CLAUDE, toModels } from './claude.js';
import { editMenu, fileMenu, linkMenu, webAddress } from './context-menu.js';
import { Copies } from './copies.js';
import { claudeFiles, claudeHome, countFiles, isOwnFolder, trashPatiently } from './deleting.js';
import { Engine } from './engine.js';
import { ROOT } from './files.js';
import { folderSettings, makeFolder, renameEmptyFolder } from './folders.js';
import { Limits } from './limits.js';
import { adoptFolder, NAME, OLD_NAME } from './moving.js';
import { Music, SONG_TYPES } from './music.js';
import { Notices } from './notices.js';
import { findFile, findFiles, openFile, startProgram } from './open-file.js';
import { Pictures } from './pictures.js';
import { APP_URL, registerScheme, serveApp } from './protocol.js';
import { askQuietly } from './quiet.js';
import { recoverFrom } from './recover.js';
import { Saves } from './saves.js';
import { Speech } from './speech.js';
import { placeWindow, SMALLEST, WindowState } from './window-state.js';
import { followZoom } from './zoom.js';

export const APP_ID = 'AIMissionControl.AgentMap';

const DEMO = process.argv.includes('--demo');
const dataDir = app.commandLine.getSwitchValue('data-dir');
const inAppData = (name) => path.join(app.getPath('appData'), name);
if (dataDir) app.setPath('userData', path.resolve(dataDir));
else if (DEMO) app.setPath('userData', inAppData(`${NAME} Demo`));
else app.setPath('userData', adoptFolder(inAppData(OLD_NAME), inAppData(NAME)));

app.setAppUserModelId(APP_ID);
app.commandLine.appendSwitch('force_high_performance_gpu');
// The keyboard's play button stays with your music player instead of the background music.
app.commandLine.appendSwitch('disable-features', 'HardwareMediaKeyHandling');
registerScheme();

let win = null;
let tray = null;
let notices = null;
let engine = null;
let account = null;
let limits = null;
let speech = null;
let music = null;
let pictures = null;
let following = null; // the chats of other Claude windows
let quitting = false;

const icon = (name) => nativeImage.createFromPath(path.join(ROOT, 'assets', name));

function tell(event) {
  if (win && !win.isDestroyed() && !win.webContents.isCrashed()) win.webContents.send('event', event);
}

function show(id) {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  if (id) tell({ type: 'open', id });
}

/** Is the user looking at the window? A minimised one can still have the focus. */
const isWatched = () => Boolean(win?.isFocused() && win.isVisible() && !win.isMinimized());

// ---- Calls from the page ----

const text = (value, max) => {
  if (typeof value !== 'string' || value.length > max) throw new Error('That text is missing or too long.');
  return value;
};
// Tests put something else in its place, so they never start an editor.
const start = (program, args) => (globalThis.startProgram ?? startProgram)(program, args);
const optional = (value, max) => (value === undefined || value === null ? '' : text(value, max));

/** Ids of pictures or files. The page never sends more than fit in one message. */
function ids(value, most, what) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > most) throw new Error(`A message can have up to ${most} ${what}.`);
  return value.map((id) => text(id, 60));
}
const pictureIds = (value) => ids(value, MOST, 'pictures');
const fileIds = (value) => ids(value, MOST_FILES, 'files');

async function realFolder(value) {
  const folder = optional(value, 1_000);
  if (!folder) return '';
  const found = path.isAbsolute(folder) && (await stat(folder).catch(() => null));
  if (!found?.isDirectory()) throw new Error('That folder does not exist any more. Choose another one.');
  return path.resolve(folder);
}

const calls = {
  list: () => engine.list(),
  async transcript(id) {
    await engine.watch(text(id, 100));
    return engine.transcript(id);
  },
  older: (id) => engine.older(text(id, 100)),
  watch: (id) => engine.watch(id === null ? null : text(id, 100)),
  create: async (request) =>
    engine.create({
      name: optional(request?.name, 200),
      prompt: optional(request?.prompt, 200_000),
      cwd: await realFolder(request?.cwd),
      mode: optional(request?.mode, 40) || 'default',
      model: optional(request?.model, 100),
      effort: optional(request?.effort, 20),
    }),
  send: (id, message, pictures, files) => engine.send(text(id, 100), text(message, 200_000), pictureIds(pictures), fileIds(files)),
  prepare: (id) => (account.current.state === 'in' ? engine.prepare(text(id, 100)) : undefined),
  addPicture(id, picture) {
    if (!(picture?.data instanceof ArrayBuffer)) throw new Error('That is not a picture.');
    return engine.addPicture(text(id, 100), { name: optional(picture.name, 300), data: picture.data });
  },
  removePicture: (id, picture) => engine.removePicture(text(id, 100), text(picture, 60)),
  // The path comes from preload.cjs, which reads it from the file itself. The page has no way to give one.
  addFile: (id, file) =>
    engine.addFile(text(id, 100), { path: optional(file?.path, 4_000), name: optional(file?.name, 300), data: file?.data instanceof ArrayBuffer ? file.data : null }),
  removeFile: (id, file) => engine.removeFile(text(id, 100), text(file, 60)),
  draft: (id) => engine.draft(text(id, 100)),
  saveDraft: (id, draft) =>
    engine.saveDraft(text(id, 100), { text: text(draft?.text, 200_000), pictures: pictureIds(draft?.pictures), files: fileIds(draft?.files) }),
  places: (id) => engine.places(text(id, 100)),
  lookBack: (id, itemId) => engine.lookBack(text(id, 100), text(itemId, 200)),
  goBack: (id, itemId, choice) => engine.goBack(text(id, 100), text(itemId, 200), { files: choice?.files === true }),
  putBack: (id, itemId) => engine.putBack(text(id, 100), text(itemId, 200)),
  interrupt: (id) => engine.interrupt(text(id, 100)),
  helper: (id, helperId) => engine.helper(text(id, 100), text(helperId, 200)),
  stopHelper: (id, helperId) => engine.stopHelper(text(id, 100), text(helperId, 200)),
  respond: (id, pendingId, response) => engine.respond(text(id, 100), text(pendingId, 200), response),
  rename: (id, name) => engine.rename(text(id, 100), text(name, 200)),
  setMode: (id, mode) => engine.setMode(text(id, 100), text(mode, 40)),
  markSeen: (id) => engine.markSeen(text(id, 100)),
  models: () => engine.models(),
  commands: (id) => engine.commands(text(id, 100)),
  setModel: (id, model) => engine.setModel(text(id, 100), text(model, 100)),
  setEffort: (id, effort) => engine.setEffort(text(id, 100), text(effort, 20)),
  hide: (id) => engine.hide(text(id, 100)),
  hidden: () => engine.hidden(),
  unhide: (id) => engine.unhide(text(id, 100)),
  removal: (id) => engine.removal(text(id, 100)),
  remove: (id, choice) => engine.remove(text(id, 100), { folder: choice?.folder === true }),
  async pickFolder() {
    const { filePaths } = await dialog.showOpenDialog(win, {
      title: 'Choose a folder for this agent',
      properties: ['openDirectory', 'createDirectory'],
    });
    return filePaths[0] ?? null;
  },
  async openFolder(id) {
    const problem = await shell.openPath(engine.folder(text(id, 100)));
    if (problem) throw new Error('That folder could not be opened.');
  },
  openInClaude: (id) => engine.openInClaude(text(id, 100)),
  openLink: (link) => shell.openExternal(webAddress(text(link, 4_000))),
  linkMenu(link, at) {
    const items = linkMenu(text(link, 4_000), {
      selected: at?.selected === true,
      contents: win.webContents,
      copy: (address) => clipboard.writeText(address),
      open: (address) => shell.openExternal(address),
    });
    popUpAt(items, at);
  },
  findFiles: (id, names) => findFiles(names, engine.folder(text(id, 100))),
  openFile: (id, name) => openFile(text(name, 1_000), engine.folder(text(id, 100)), { shell, start }),
  async fileMenu(id, name, at) {
    const file = await findFile(text(name, 1_000), engine.folder(text(id, 100)));
    if (!file) throw new Error('it is not there any more.');
    const items = fileMenu({
      selected: at?.selected === true,
      contents: win.webContents,
      open: () => calls.openFile(id, name).catch((error) => console.error(`Could not open a file: ${error.message}`)),
      show: () => shell.showItemInFolder(file.path),
      copy: () => clipboard.writeText(file.path),
    });
    popUpAt(items, at);
  },
  limits: () => limits.current,
  auth: () => account.current,
  signIn: () => account.signIn(),
  speech: () => speech.current,
  speechDownload: () => void speech.download(),
  speechCancel: () => speech.cancel(),
  music: () => music.current,
  async pickSong() {
    const { filePaths } = await dialog.showOpenDialog(win, {
      title: 'Choose a song to play in the background',
      defaultPath: music.song || app.getPath('music'),
      filters: [{ name: 'Music', extensions: SONG_TYPES }],
      properties: ['openFile'],
    });
    if (!filePaths[0]) return null;
    music.choose(filePaths[0]);
    return music.current;
  },
  useSong(own) {
    music.use(own === true);
    return music.current;
  },
};

ipcMain.handle('call', async (event, method, args) => {
  const ours = event.senderFrame?.url.startsWith('app://ui/') && event.sender === win?.webContents;
  if (!ours || !Object.hasOwn(calls, method) || !Array.isArray(args)) return { error: 'Not allowed.' };
  try {
    return { value: await calls[method](...args) };
  } catch (error) {
    return { error: error.message };
  }
});

// ---- Agents ----

/** A folder's own Claude settings can run commands without asking, so they are only used if the user agrees. */
async function trustFolder(cwd) {
  const home = app.getPath('home');
  const found = folderSettings(cwd).filter((file) => path.dirname(path.dirname(file)) !== home);
  if (!found.length) return true;
  const { response } = await dialog.showMessageBox(win, {
    type: 'question',
    title: 'Use this folder’s Claude settings?',
    message: 'This folder comes with its own Claude settings.',
    detail: `They can run commands on your computer without asking first. Only use them if you made this folder or trust who did.\n\n${found.join('\n')}`,
    buttons: ['Use them', 'Ignore them'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  return response === 0;
}

const speechDir = () => path.join(app.getPath('userData'), 'speech');

function startEngine() {
  const claude = { env: agentEnv(), pathToClaudeCodeExecutable: CLAUDE };
  const quietly = (what, more) => askQuietly(query, { ...claude, cwd: app.getPath('userData'), ...more }, what);
  let asked = false;
  account = new Account((auth) => {
    tell({ type: 'auth', auth });
    if (auth.state === 'out') {
      asked = false;
      limits.stop();
    }
    if (auth.state !== 'in' || asked) return;
    asked = true;
    quietly(async (chat) => {
      engine.setModels(toModels(await chat.supportedModels()));
      await limits.start(chat);
    }).catch((error) => {
      asked = false;
      limits.start();
      console.error(`Could not list the models: ${error.message}`);
    });
  });
  limits = new Limits({
    // Asked every few minutes, so without starting what the user's own settings would start each time.
    quietly: (what) => quietly(what, { settingSources: [] }),
    running: () => engine.running(),
    visible: () => Boolean(win?.isVisible() && !win.isMinimized()),
    onChange: (current) => tell({ type: 'limits', limits: current }),
  });
  speech = new Speech({ dir: speechDir(), onChange: (state) => tell({ type: 'speech', speech: state }) });
  const chats = new ClaudeChats({
    sdk: { getSessionInfo, getSessionMessages, listSessions, renameSession },
    claude: CLAUDE,
    env: agentEnv(),
    home: claudeHome(),
    app: new ClaudeApp(),
  });
  // Agents from before the new name keep their folders where they are, because Claude finds a chat by its folder.
  const [parent, oldParent] = [NAME, OLD_NAME].map((name) => path.join(app.getPath('documents'), name));
  engine = new Engine({
    query,
    saves: new Saves(path.join(app.getPath('userData'), 'agents')),
    makeFolder: (name) => makeFolder(parent, name),
    renameFolder: renameEmptyFolder,
    trustFolder,
    disk: {
      isOwn: async (folder) => (await isOwnFolder(parent, folder)) || (await isOwnFolder(oldParent, folder)),
      count: countFiles,
      claudeFiles: (sessions, folderGone) => claudeFiles(claudeHome(), sessions, folderGone),
      trash: (item) => trashPatiently((target) => shell.trashItem(target), item),
    },
    chats,
    pictures,
    attached: new Attached(path.join(app.getPath('userData'), 'files'), { temp: app.getPath('temp') }),
    copies: new Copies(path.join(app.getPath('userData'), 'undone')),
    options: claude,
  });

  const last = new Map(engine.list().map((agent) => [agent.id, agent]));
  engine.on('event', (event) => {
    tell(event);
    if (event.type === 'removed') notices?.drop(event.id);
    if (event.type !== 'agent') return;
    const { id, name, status, activity, elsewhere } = event.agent;
    const before = last.get(id);
    last.set(id, event.agent);
    if (status === before?.status) return;
    if (before?.status === 'working') limits.look();
    // The Claude app speaks for itself. An older notification about this chat is no longer true.
    if (elsewhere || before?.elsewhere || isWatched() || status === 'working' || status === 'idle') return void notices?.drop(id);
    if (status === 'needs') callOver(id, `${name} needs you`, activity);
    // With helpers at work Claude goes on by itself, and this is said when that is done.
    if (status === 'done' && !awaitsHelpers(event.agent)) callOver(id, `${name} finished`, stillRuns(event.agent) ? activity : 'Open it to see the result.');
    if (status === 'error') callOver(id, `${name} stopped`, 'Something went wrong.');
  });
  engine.on('signed-out', () => account.lost());
  engine.on('limit', (info) => limits.hear(info));
  following = chats.follow({
    onChats: async () => engine.syncChats(await chats.list()),
    onOpen: async () => engine.syncOpen(await chats.open()),
  });
  account.check();
}

function callOver(id, title, content) {
  win?.flashFrame(true);
  notices?.add({ id, title, content, icon: icon('icon-256.png') });
}

// ---- Window ----

/** The page crashed again and again. */
async function askToTryAgain() {
  if (!win) return false;
  const { response } = await dialog.showMessageBox({
    type: 'error',
    title: NAME,
    message: 'The window keeps crashing.',
    detail: 'Your agents are not affected and go on working. Updating the driver of your graphics card often helps.',
    buttons: ['Try again', 'Leave it'],
    cancelId: 1,
    noLink: true,
  });
  return response === 0;
}

const TITLE_BAR = { color: 'rgba(0, 0, 0, 0)', symbolColor: '#a9b3c4', height: 40 };

/** Shows a menu at a point of the window. */
function popUp(items, { x, y, menuSourceType }) {
  if (!items.length || !Number.isFinite(x) || !Number.isFinite(y)) return;
  Menu.buildFromTemplate(items).popup({ window: win, x: Math.round(x), y: Math.round(y), sourceType: menuSourceType });
}

/** The same for a place the page names, which knows nothing of the zoom. */
function popUpAt(items, at) {
  const zoom = win.webContents.getZoomFactor();
  popUp(items, { x: at?.x * zoom, y: at?.y * zoom });
}

function createWindow() {
  const state = new WindowState(path.join(app.getPath('userData'), 'window.json'));
  const main = screen.getPrimaryDisplay();
  const screens = [main, ...screen.getAllDisplays().filter(({ id }) => id !== main.id)].map((display) => display.workArea);
  win = new BrowserWindow({
    ...placeWindow(state.bounds, screens),
    minWidth: SMALLEST.width,
    minHeight: SMALLEST.height,
    show: false,
    title: NAME,
    backgroundColor: '#04060a',
    icon: path.join(ROOT, 'assets', 'icon.ico'),
    titleBarStyle: 'hidden',
    titleBarOverlay: TITLE_BAR,
    webPreferences: {
      preload: path.join(ROOT, 'src', 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: true,
      additionalArguments: DEMO ? ['--demo'] : [],
    },
  });
  win.once('ready-to-show', () => {
    if (state.maximised) win.maximize();
    win.show();
  });
  state.follow(win);
  followZoom(win, { state, overlay: TITLE_BAR, tell });
  win.on('focus', () => {
    win.flashFrame(false);
    notices?.clear();
    following?.look();
    limits?.look();
  });
  // Closed to the tray, only the music stops. The page still has to say when an agent finishes.
  win.on('hide', () => tell({ type: 'away', away: true }));
  win.on('show', () => tell({ type: 'away', away: false }));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  recoverFrom(win.webContents, { reload: () => win?.webContents.reload(), giveUp: askToTryAgain });
  // Links and the map deal with the right button themselves, so this is not called for them.
  win.webContents.on('context-menu', (_event, params) => popUp(editMenu(params, win.webContents), params));

  // Closing the window while agents are working keeps them going in the tray.
  win.on('close', (event) => {
    if (quitting || !engine?.isBusy()) return;
    event.preventDefault();
    win.hide();
    notices?.add({
      id: null,
      title: 'Still running',
      content: 'Your agents are still working. Click the tray icon to come back.',
      icon: icon('icon-256.png'),
    });
  });
  win.on('closed', () => {
    win = null;
  });
  win.loadURL(APP_URL);
}

function createTray() {
  tray = new Tray(icon('tray.png'));
  tray.setToolTip(NAME);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: `Open ${NAME}`, click: () => show() },
      { type: 'separator' },
      { label: 'Quit and stop agents', click: () => app.quit() },
    ]),
  );
  tray.on('click', () => show());
  notices = new Notices(tray, show);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let ended = false;
  app.on('second-instance', () => {
    if (win) show();
    else if (quitting) app.relaunch(); // it was opened again while the last agents were still being stopped
  });
  app.on('before-quit', () => {
    quitting = true;
  });
  app.on('will-quit', (event) => {
    if (ended) return;
    account?.stop();
    speech?.cancel();
    following?.stop();
    if (!engine) return;
    // What agents left running in the background needs a moment to end.
    event.preventDefault();
    engine.shutdown().finally(() => {
      ended = true;
      app.quit();
    });
  });
  app.on('window-all-closed', () => app.quit());

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    nativeTheme.themeSource = 'dark'; // for the menus Windows draws, whatever its own theme
    // The page may copy text (the Copy buttons) and listen to the microphone (dictation), and nothing else.
    const allowed = (contents, permission, kinds) =>
      contents === win?.webContents &&
      (permission === 'clipboard-sanitized-write' || (permission === 'media' && kinds.length > 0 && kinds.every((kind) => kind === 'audio')));
    session.defaultSession.setPermissionRequestHandler((contents, permission, answer, details) =>
      answer(allowed(contents, permission, details.mediaTypes ?? [])),
    );
    session.defaultSession.setPermissionCheckHandler((contents, permission, _origin, details) =>
      allowed(contents, permission, [details.mediaType].filter(Boolean)),
    );
    music = new Music(path.join(app.getPath('userData'), 'music.json'));
    pictures = new Pictures(path.join(app.getPath('userData'), 'pictures'));
    serveApp({ speechDir: speechDir(), song: () => music.song, picture: (pathname) => pictures.find(pathname) });
    if (!DEMO) startEngine();
    createWindow();
    createTray();
    // Reload and developer tools, since the app is meant to be worked on.
    win.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return;
      if (input.key === 'F12') win.webContents.toggleDevTools();
      if (input.key === 'F5') win.webContents.reload();
    });
  });
}
