// The window: its place, its zoom, its right-click menu and its notifications.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { editMenu, linkMenu, webAddress } from '../src/main/context-menu.js';
import { Notices } from '../src/main/notices.js';
import { placeWindow, WindowState } from '../src/main/window-state.js';
import { followZoom, mostZoom, STEPS, stepZoom, zoomKey } from '../src/main/zoom.js';

const temp = () => mkdtempSync(path.join(tmpdir(), 'eh-test-'));

// ---- Its place ----

const MAIN = { x: 0, y: 0, width: 1858, height: 1080 };
const WIDE = { x: 1920, y: -186, width: 3378, height: 1440 };

test('the first time, the window opens in the middle of the main screen', () => {
  assert.deepEqual(placeWindow(undefined, [MAIN, WIDE]), { x: 179, y: 80, width: 1500, height: 920 });
  assert.deepEqual(placeWindow(undefined, [{ x: 0, y: 0, width: 1280, height: 720 }]), { x: 0, y: 0, width: 1280, height: 720 });
  for (const odd of [null, 'x', {}, { x: 1, y: 2, width: 0, height: 5 }, { x: null, y: 0, width: 900, height: 600 }]) {
    assert.equal(placeWindow(odd, [MAIN]).x, 179);
  }
});

test('it opens exactly where it was, on any screen and also across two', () => {
  const places = [
    { x: 2500, y: -100, width: 2000, height: 1200 },
    { x: 1400, y: 40, width: 1500, height: 920 },
    { x: -40, y: 10, width: 900, height: 600 }, // hanging over the edge a little
  ];
  for (const place of places) assert.deepEqual(placeWindow(place, [MAIN, WIDE]), place);
});

test('without its monitor it opens on the main screen, no larger than that', () => {
  assert.deepEqual(placeWindow({ x: 2500, y: 0, width: 1000, height: 700 }, [MAIN]), { x: 429, y: 190, width: 1000, height: 700 });
  assert.deepEqual(placeWindow({ x: 1920, y: -186, width: 3000, height: 1400 }, [MAIN]), { ...MAIN });
});

test('when its monitor shrank it moves back into sight', () => {
  const small = { x: 0, y: 0, width: 1280, height: 720 };
  assert.deepEqual(placeWindow({ x: 100, y: 100, width: 1500, height: 920 }, [small]), small);
  assert.deepEqual(placeWindow({ x: 700, y: 300, width: 1000, height: 650 }, [small]), { x: 280, y: 70, width: 1000, height: 650 });
  // Its title bar is above the screen, where it cannot be dragged.
  assert.equal(placeWindow({ x: 100, y: -300, width: 1000, height: 700 }, [MAIN]).y, 0);
});

class FakeWindow extends EventEmitter {
  bounds = { x: 1, y: 2, width: 1000, height: 700 };
  normal = this.bounds;
  is = 'normal';
  isDestroyed = () => false;
  isMinimized = () => this.is === 'minimised';
  isMaximized = () => this.is === 'maximised';
  isFullScreen = () => false;
  getBounds = () => this.bounds;
  getNormalBounds = () => this.normal;
}

test('size, place and maximised are written down, and minimising changes nothing', () => {
  const file = path.join(temp(), 'data', 'window.json');
  const win = new FakeWindow();
  const state = new WindowState(file);
  assert.equal(state.bounds, undefined);
  assert.equal(state.maximised, false);
  state.follow(win);
  win.emit('close');
  assert.deepEqual(new WindowState(file).bounds, win.normal);

  win.is = 'maximised';
  win.bounds = { ...MAIN };
  win.emit('close');
  assert.deepEqual(new WindowState(file).bounds, win.normal);
  assert.equal(new WindowState(file).maximised, true);

  win.is = 'minimised';
  win.bounds = { x: -32000, y: -32000, width: 160, height: 28 };
  win.emit('close');
  assert.equal(new WindowState(file).maximised, true);
  assert.deepEqual(new WindowState(file).bounds, win.normal);

  writeFileSync(file, 'not json');
  assert.equal(new WindowState(file).bounds, undefined);
});

test('dragging the window writes its place down once, when it has come to rest', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const file = path.join(temp(), 'window.json');
  const win = new FakeWindow();
  new WindowState(file).follow(win);
  for (let x = 0; x < 50; x++) {
    win.bounds = { ...win.bounds, x };
    win.emit('move');
    t.mock.timers.tick(16);
  }
  assert.equal(existsSync(file), false);
  t.mock.timers.tick(500);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).bounds.x, 49);
});

// ---- Its zoom ----

test('the zoom keys work on the number pad and on other keyboards', () => {
  const press = (key, code = '', more = {}) => zoomKey({ type: 'keyDown', key, code, control: true, alt: false, meta: false, ...more });
  for (const [key, code] of [['=', 'Equal'], ['+', 'Equal'], ['+', 'NumpadAdd'], ['+', 'BracketRight'], ['+', 'Digit1']]) assert.equal(press(key, code), 'in');
  for (const [key, code] of [['-', 'Minus'], ['_', 'Minus'], ['-', 'NumpadSubtract'], ['-', 'Slash'], ['-', 'Digit6']]) assert.equal(press(key, code), 'out');
  for (const [key, code] of [['0', 'Digit0'], ['0', 'Numpad0'], ['à', 'Digit0']]) assert.equal(press(key, code), 'reset');
  assert.equal(press('Insert', 'Numpad0'), null); // Ctrl+Insert copies
  assert.equal(press('+', 'Equal', { control: false }), null);
  assert.equal(press('+', 'BracketRight', { alt: true }), null); // AltGr
  assert.equal(press('+', 'Equal', { type: 'keyUp' }), null);
  assert.equal(press('n', 'KeyN'), null);
});

test('zoom goes up and down in steps and stops at the ends', () => {
  let at = 1;
  const seen = [];
  for (let n = 0; n < 8; n++) seen.push((at = stepZoom(at, 'in')));
  assert.deepEqual(seen, [1.1, 1.25, 1.5, 1.75, 2, 2, 2, 2]);
  for (let n = 0; n < 12; n++) at = stepZoom(at, 'out');
  assert.equal(at, 0.8);
  assert.equal(stepZoom(1.75, 'reset'), 1);
  assert.equal(stepZoom(1.7499999999999998, 'in'), 2); // the browser gives back almost the same number
});

test('a small window gets only as much zoom as it has room for', () => {
  assert.equal(mostZoom({ width: 900, height: 600 }), 1.5);
  assert.equal(mostZoom({ width: 1500, height: 920 }), 2);
  assert.equal(mostZoom({ width: 1000, height: 600 }), 1.5);
  assert.equal(mostZoom({ width: 100, height: 100 }), STEPS[0]);
});

test('zoom is kept, gives way to a small window and comes back in a large one', () => {
  const win = new FakeWindow();
  win.webContents = new EventEmitter();
  const said = [];
  let size = [1500, 920];
  let factor = 0;
  let bar = 0;
  win.getContentSize = () => size;
  win.webContents.setZoomFactor = (value) => (factor = value);
  win.setTitleBarOverlay = ({ height }) => (bar = height);
  const state = new WindowState(path.join(temp(), 'window.json'));
  assert.equal(state.zoom, 1);
  state.keep({ zoom: 1.75 });
  followZoom(win, { state, overlay: { height: 40 }, tell: (event) => said.push(event) });
  win.webContents.emit('dom-ready');
  assert.equal(factor, 1.75);
  assert.equal(bar, 70);

  size = [900, 600];
  win.emit('resize');
  assert.equal(factor, 1.5);
  assert.equal(said.length, 0); // nobody asked
  const press = (key) => win.webContents.emit('before-input-event', { preventDefault() {} }, { type: 'keyDown', key, code: '', control: true });
  press('+');
  assert.equal(state.zoom, 1.75);
  assert.deepEqual(said.at(-1), { type: 'zoom', percent: 150, full: true });
  size = [1500, 920];
  win.emit('resize');
  assert.equal(factor, 1.75);

  size = [900, 600];
  win.emit('resize');
  press('-'); // from what is on screen
  assert.equal(state.zoom, 1.25);
  assert.deepEqual(said.at(-1), { type: 'zoom', percent: 125, full: false });
  press('0');
  assert.equal(factor, 1);
  assert.equal(bar, 40);
});

// ---- Its right-click menu ----

const labels = (items) => items.map((item) => (item.type === 'separator' ? '-' : item.enabled === false ? `(${item.label})` : item.label));
const flags = { canUndo: true, canCut: true, canCopy: true, canPaste: true, canSelectAll: true };
const field = { isEditable: true, editFlags: flags, selectionText: '', misspelledWord: '', dictionarySuggestions: [] };

/** Stands in for the page and remembers what it was told to do. */
function page() {
  const did = [];
  const does = (name) => (...args) => did.push([name, ...args]);
  const contents = { session: { addWordToSpellCheckerDictionary: does('learn') } };
  for (const name of ['undo', 'cut', 'copy', 'paste', 'selectAll', 'replaceMisspelling']) contents[name] = does(name);
  return { did, contents };
}

test('a text field offers the usual things, and what cannot be done now is off', () => {
  const { did, contents } = page();
  const items = editMenu({ ...field, editFlags: { ...flags, canUndo: false, canCut: false, canCopy: false } }, contents);
  assert.deepEqual(labels(items), ['(Undo)', '-', '(Cut)', '(Copy)', 'Paste', '-', 'Select all']);
  for (const item of items) item.click?.();
  assert.deepEqual(did.flat(), ['undo', 'cut', 'copy', 'paste', 'selectAll']);
});

test('a misspelled word comes with suggestions and can be learned', () => {
  const { did, contents } = page();
  const items = editMenu({ ...field, misspelledWord: 'R&Dd', dictionarySuggestions: ['R&D', 'Red', 'Rod', 'Rid', 'Rad', 'Rued', 'Reed'] }, contents);
  assert.deepEqual(labels(items).slice(0, 8), ['R&&D', 'Red', 'Rod', 'Rid', 'Rad', '-', 'Add to dictionary', '-']);
  items[0].click();
  items[6].click();
  assert.deepEqual(did, [['replaceMisspelling', 'R&D'], ['learn', 'R&Dd']]);
  assert.deepEqual(labels(editMenu({ ...field, misspelledWord: 'xqzt' }, contents)).slice(0, 3), ['(No suggestions)', '-', 'Add to dictionary']);
});

test('selected text can be copied, and everywhere else there is no menu', () => {
  const { contents } = page();
  const params = { ...field, isEditable: false };
  assert.deepEqual(labels(editMenu({ ...params, selectionText: 'some words' }, contents)), ['Copy']);
  assert.deepEqual(editMenu({ ...params, selectionText: ' \n' }, contents), []);
  assert.deepEqual(editMenu(params, contents), []);
});

test('a link can be opened and its address copied, web links only', () => {
  const { contents, did } = page();
  const act = { contents, copy: (address) => did.push(['copied', address]), open: (address) => did.push(['opened', address]) };
  const items = linkMenu('https://example.com/a?b=1&c=2', { ...act, selected: false });
  assert.deepEqual(labels(items), ['Open link', 'Copy link address']);
  for (const item of items) item.click();
  assert.deepEqual(did, [['opened', 'https://example.com/a?b=1&c=2'], ['copied', 'https://example.com/a?b=1&c=2']]);
  assert.deepEqual(labels(linkMenu('http://example.com', { ...act, selected: true })), ['Open link', 'Copy link address', '-', 'Copy']);
  for (const bad of ['javascript:alert(1)', 'file:///C:/a.txt', 'ms-settings:', 'not a link', '']) {
    assert.throws(() => webAddress(bad), bad);
    assert.throws(() => linkMenu(bad, act), bad);
  }
});

// ---- Its notifications ----

/** Behaves like Windows 10: a new balloon first closes the old one, and a click closes without saying so. */
class FakeTray extends EventEmitter {
  up = null;
  seen = [];
  displayBalloon({ title }) {
    const old = this.up;
    this.up = title;
    this.seen.push(title);
    if (old) this.emit('balloon-closed');
    this.emit('balloon-show');
  }
  removeBalloon() {
    if (!this.up) return;
    this.up = null;
    this.emit('balloon-closed');
  }
  timeOut() {
    this.up = null;
    this.emit('balloon-closed');
  }
  click() {
    this.up = null;
    this.emit('balloon-click');
  }
}

function notifications(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const tray = new FakeTray();
  const opened = [];
  const notices = new Notices(tray, (id) => opened.push(id));
  const wait = (ms) => t.mock.timers.tick(ms);
  /** Says these all at once, and gives Windows the time to show the first. */
  const say = (...all) => {
    for (const [id, title] of all) notices.add({ id, title, content: '' });
    wait(300);
  };
  const timeOut = () => {
    tray.timeOut();
    wait(300);
  };
  return { tray, opened, notices, say, wait, timeOut };
}

test('two that finish together are shown one after the other', (t) => {
  const { tray, opened, say, timeOut } = notifications(t);
  say(['a', 'A finished'], ['b', 'B finished']);
  assert.deepEqual(tray.seen, ['A finished']);
  timeOut();
  assert.equal(tray.up, 'B finished');
  tray.click();
  assert.deepEqual(opened, ['b']);
});

test('a click opens the chat on screen, and the others have no need to call any more', (t) => {
  const { tray, opened, say, wait } = notifications(t);
  say(['a', 'A finished'], ['b', 'B finished']);
  tray.click();
  wait(60_000);
  assert.deepEqual(opened, ['a']);
  assert.equal(tray.up, null);
});

test('one chat never has two notifications', (t) => {
  const { tray, say, timeOut } = notifications(t);
  say(['a', 'A needs you'], ['b', 'B needs you'], ['b', 'B stopped']);
  say(['a', 'A finished']);
  assert.deepEqual(tray.seen, ['A needs you', 'A finished']);
  timeOut();
  assert.equal(tray.up, 'B stopped');
  timeOut();
  assert.deepEqual(tray.seen, ['A needs you', 'A finished', 'B stopped']);
});

test('a chat that keeps changing its mind is only heard once it has settled', (t) => {
  const { tray, notices, say } = notifications(t);
  notices.add({ id: 'a', title: 'A needs you', content: '' });
  notices.drop('a');
  notices.add({ id: 'a', title: 'A finished', content: '' });
  notices.drop('a');
  say(['a', 'A stopped']);
  assert.deepEqual(tray.seen, ['A stopped']);
});

test('a notification goes when its chat goes on, and all of them when the user is back', (t) => {
  const { tray, notices, say, wait } = notifications(t);
  say(['a', 'A'], ['b', 'B'], ['c', 'C']);
  notices.drop('b');
  notices.drop('a');
  wait(300);
  assert.equal(tray.up, 'C');
  notices.drop('c');
  wait(300);
  assert.equal(tray.up, null);
  say(['a', 'A'], ['b', 'B']);
  notices.clear();
  wait(60_000);
  assert.equal(tray.up, null);
  assert.deepEqual(tray.seen, ['A', 'C', 'A']);
});

test('a click on an older one opens its chat only when it is clear which one that was', (t) => {
  const { tray, opened, say, timeOut } = notifications(t);
  say(['a', 'A finished']);
  timeOut();
  tray.click();
  assert.deepEqual(opened, ['a']);
  say(['a', 'A finished'], ['b', 'B finished']);
  timeOut();
  timeOut();
  tray.click();
  assert.deepEqual(opened, ['a', null]);
});

test('the next one comes even when Windows never says that the last one has gone', (t) => {
  const { tray, say, wait } = notifications(t);
  say(['a', 'A'], ['b', 'B']);
  wait(29_000);
  assert.equal(tray.up, 'A');
  wait(1_000);
  wait(300);
  assert.equal(tray.up, 'B');
});
