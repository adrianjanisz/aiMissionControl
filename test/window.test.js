// The window: its place, its zoom, its right-click menu and its notifications.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { placeWindow, WindowState } from '../src/main/window-state.js';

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
