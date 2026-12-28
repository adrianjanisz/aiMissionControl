import { query } from '@anthropic-ai/claude-agent-sdk';
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, session, shell, Tray } from 'electron';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { Account, agentEnv, CLAUDE } from './claude.js';
import { Engine } from './engine.js';
import { ROOT } from './files.js';
import { folderSettings, makeFolder } from './folders.js';
import { APP_URL, registerScheme, serveApp } from './protocol.js';
import { Saves } from './saves.js';

export const APP_ID = 'EventHorizon.AgentMap';

const DEMO = process.argv.includes('--demo');
const dataDir = app.commandLine.getSwitchValue('data-dir');
if (dataDir) app.setPath('userData', path.resolve(dataDir));
else if (DEMO) app.setPath('userData', path.join(app.getPath('appData'), 'Event Horizon Demo'));

app.setAppUserModelId(APP_ID);
app.commandLine.appendSwitch('force_high_performance_gpu');
registerScheme();

let win = null;
let tray = null;
let engine = null;
let account = null;
let quitting = false;

const icon = (name) => nativeImage.createFromPath(path.join(ROOT, 'assets', name));

function tell(event) {
  if (win && !win.isDestroyed()) win.webContents.send('event', event);
}

function show(id) {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  if (id) tell({ type: 'open', id });
}

// ---- Calls from the page ----

const text = (value, max) => {
  if (typeof value !== 'string' || value.length > max) throw new Error('That text is missing or too long.');
  return value;
};
const optional = (value, max) => (value === undefined || value === null ? '' : text(value, max));

async function realFolder(value) {
  const folder = optional(value, 1_000);
  if (!folder) return '';
  const found = path.isAbsolute(folder) && (await stat(folder).catch(() => null));
  if (!found?.isDirectory()) throw new Error('That folder does not exist any more. Choose another one.');
  return path.resolve(folder);
}

const calls = {
  list: () => engine.list(),
  transcript: (id) => engine.transcript(text(id, 100)),
  create: async (request) =>
    engine.create({
      name: optional(request?.name, 200),
      prompt: optional(request?.prompt, 200_000),
      cwd: await realFolder(request?.cwd),
      mode: optional(request?.mode, 40) || 'default',
      model: optional(request?.model, 100),
    }),
  send: (id, message) => engine.send(text(id, 100), text(message, 200_000)),
  interrupt: (id) => engine.interrupt(text(id, 100)),
  respond: (id, pendingId, response) => engine.respond(text(id, 100), text(pendingId, 200), response),
  rename: (id, name) => engine.rename(text(id, 100), text(name, 200)),
  setMode: (id, mode) => engine.setMode(text(id, 100), text(mode, 40)),
  markSeen: (id) => engine.markSeen(text(id, 100)),
  remove: (id) => engine.remove(text(id, 100)),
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
  async openLink(link) {
    const url = new URL(text(link, 4_000));
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Only web links can be opened.');
    await shell.openExternal(url.href);
  },
  auth: () => account.current,
  signIn: () => account.signIn(),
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

function startEngine() {
  account = new Account((auth) => tell({ type: 'auth', auth }));
  engine = new Engine({
    query,
    saves: new Saves(path.join(app.getPath('userData'), 'agents')),
    makeFolder: (name) => makeFolder(path.join(app.getPath('documents'), 'Event Horizon'), name),
    trustFolder,
    options: { env: agentEnv(), pathToClaudeCodeExecutable: CLAUDE },
  });

  const last = new Map(engine.list().map((agent) => [agent.id, agent.status]));
  engine.on('event', (event) => {
    tell(event);
    if (event.type !== 'agent') return;
    const { id, name, status, activity } = event.agent;
    const before = last.get(id);
    last.set(id, status);
    if (status === before || win?.isFocused()) return;
    if (status === 'needs') callOver(id, `${name} needs you`, activity);
    if (status === 'done') callOver(id, `${name} finished`, 'Open it to see the result.');
    if (status === 'error') callOver(id, `${name} stopped`, 'Something went wrong.');
  });
  engine.on('signed-out', () => account.lost());
  account.check();
}

let calledFor = null;
function callOver(id, title, content) {
  calledFor = id;
  win?.flashFrame(true);
  tray?.displayBalloon({ title, content, icon: icon('icon-256.png'), noSound: true });
}

// ---- Window ----

function createWindow() {
  win = new BrowserWindow({
    width: 1500,
    height: 920,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'Event Horizon',
    backgroundColor: '#04060a',
    icon: path.join(ROOT, 'assets', 'icon.ico'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: 'rgba(0, 0, 0, 0)', symbolColor: '#a9b3c4', height: 40 },
    webPreferences: {
      preload: path.join(ROOT, 'src', 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: true,
      additionalArguments: DEMO ? ['--demo'] : [],
    },
  });
  win.once('ready-to-show', () => win.show());
  win.on('focus', () => win.flashFrame(false));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());

  // Closing the window while agents are working keeps them going in the tray.
  win.on('close', (event) => {
    if (quitting || !engine?.isBusy()) return;
    event.preventDefault();
    win.hide();
    calledFor = null;
    tray?.displayBalloon({
      title: 'Still running',
      content: 'Your agents are still working. Click the tray icon to come back.',
      icon: icon('icon-256.png'),
      noSound: true,
    });
  });
  win.on('closed', () => {
    win = null;
  });
  win.loadURL(APP_URL);
}

function createTray() {
  tray = new Tray(icon('tray.png'));
  tray.setToolTip('Event Horizon');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Event Horizon', click: () => show() },
      { type: 'separator' },
      { label: 'Quit and stop agents', click: () => app.quit() },
    ]),
  );
  tray.on('click', () => show());
  tray.on('balloon-click', () => show(calledFor));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => show());
  app.on('before-quit', () => {
    quitting = true;
  });
  app.on('will-quit', () => {
    account?.stop();
    engine?.shutdown();
  });
  app.on('window-all-closed', () => app.quit());

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    // The page may put text on the clipboard (the Copy buttons) and nothing else.
    const allowed = (permission) => permission === 'clipboard-sanitized-write';
    session.defaultSession.setPermissionRequestHandler((_contents, permission, answer) => answer(allowed(permission)));
    session.defaultSession.setPermissionCheckHandler((_contents, permission) => allowed(permission));
    serveApp();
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
