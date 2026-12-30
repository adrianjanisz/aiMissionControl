// Opening files that Claude writes about: which names count, and that nothing is ever run.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileMenu } from '../src/main/context-menu.js';
import { editorFor, findFile, findFiles, openFile, wayToOpen } from '../src/main/open-file.js';
import { nameInLink, readName } from '../src/renderer/file-names.js';
import { createFileLinks, fileOf, placeWords } from '../src/renderer/ui/file-links.js';
import { tick } from './fakes.js';

const BINARY = Buffer.from([0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0]);

function setup() {
  const root = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'eh-open-')));
  const folder = path.join(root, 'chat');
  const put = (name, data = 'words') => {
    const file = path.resolve(folder, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, data);
    return file;
  };
  mkdirSync(folder);
  const opened = [];
  const shell = {
    problem: '',
    openPath: async (what) => (opened.push(['program', what]), shell.problem),
    showItemInFolder: (what) => void opened.push(['show', what]),
  };
  const start = async (program, args) => void opened.push(['start', path.win32.basename(program), ...args]);
  const openIt = async (name) => {
    opened.length = 0;
    await openFile(name, folder, { shell, start });
    return opened;
  };
  return { root, folder, put, openIt, shell, start, opened };
}

// ---- Reading a name ----

test('a name is read the way Claude writes it', () => {
  for (const [text, place, line = 0, column = 0] of [
    ['src/app.js', 'src\\app.js'], ['docs\\notes.md:12', 'docs\\notes.md', 12], ['a.js:12:5', 'a.js', 12, 5], ['a.js:12-20', 'a.js', 12], ['src/a.js#L7', 'src\\a.js', 7], ['a.js#L7-L9', 'a.js', 7],
    ['C:\\Users\\x\\My report.pdf', 'C:\\Users\\x\\My report.pdf'], ['c:/work/a.txt:3', 'c:\\work\\a.txt', 3], ['Zażółć.md', 'Zażółć.md'], ['.gitignore', '.gitignore'], ['./a.js', '.\\a.js'], ['../a.js', '..\\a.js'],
    ['src/', 'src\\'], ['LICENSE', 'LICENSE'], [' a.js ', 'a.js'], ['C:\\', 'C:\\'], ['notes #2.md', 'notes #2.md'], ['console.log', 'console.log'], ['com10.txt', 'com10.txt'],
  ]) assert.deepEqual(readName(text), { path: place, line, column }, text);
  for (const text of [
    '', ' ', '.', './', '/', '\\', '..\\..\\a|b', 'https://example.com/a.js', 'mailto:me@example.com', '/etc/passwd', '~\\a:b', 'C:a.txt', 'a.txt:stream', 'a.txt:$DATA', 'a.txt::$DATA', 'a.txt:s:12', 'C:\\a.txt:s',
    '\\\\server\\share\\a.pdf', '//server/share/a.pdf', '\\\\?\\C:\\a.txt', '\\\\.\\COM1', '\\\\.\\pipe\\x', 'src//a.js', 'C:\\\\server\\a', 'nul', 'NUL.txt', 'src/con', 'com1.log', 'LPT9', 'aux .txt', 'COM¹', 'CONIN$', 'nul:3',
    'a\nb', 'a\0b', 'a*.js', 'what?', '<b>', '"a"', 'a|b', 'evil.exe.', 'evil.exe ./x', 'dir./a.js', 'cod\u202efdp.exe', 'x'.repeat(1001), null, undefined, 7, {}, ['a.js'],
  ]) assert.equal(readName(text), null, JSON.stringify(text));
  assert.deepEqual(['src/my%20file.js#L3', 'file:///C:/a%20b/%C5%BC.pdf', '100%.txt', 'file://server/x', 'a.js'].map(nameInLink), ['src/my file.js#L3', 'C:/a b/ż.pdf', '100%.txt', 'file://server/x', 'a.js']);
  assert.equal(readName(nameInLink('%5C%5Cserver%5Cx')), null);
});

// ---- Finding it ----

test('only files in the chat’s folder count, or full paths that are there', async () => {
  const { root, folder, put } = setup();
  const app = put('src\\App.js');
  const outside = put('..\\outside.txt');
  mkdirSync(path.join(root, 'chat-2'));
  assert.deepEqual(await findFile('src/app.js:12:3', folder), { path: app, folder: false, line: 12, column: 3 });
  assert.deepEqual(await findFiles(['src/app.js', 'src', 'src/gone.js', 'src/app.js/x', '../outside.txt', '../chat-2', outside, 'nul', '\\\\localhost\\c$\\Windows', '..\\chat\\src', 7], folder), [
    { path: app, folder: false }, { path: path.join(folder, 'src'), folder: true }, null, null, null, null, { path: outside, folder: false }, null, null, { path: path.join(folder, 'src'), folder: true }, null,
  ]);
  assert.deepEqual(await findFile('C:\\', folder), { path: 'C:\\', folder: true, line: 0, column: 0 });
  await assert.rejects(findFiles(Array(201).fill('a'), folder), /too many/);
  await assert.rejects(findFiles('a', folder), /too many/);
  assert.deepEqual(await findFiles(['a.js', 'src'], '\\\\localhost\\c$\\Windows'), [null, null]);
});

test('links are followed first, and never to another computer or in circles', async () => {
  const { root, folder, put } = setup();
  const target = put('..\\elsewhere\\tool.exe', BINARY);
  symlinkSync(path.dirname(target), path.join(folder, 'link'), 'junction');
  assert.equal((await findFile('link/tool.exe', folder)).path, target);
  symlinkSync(path.join(folder, 'two'), path.join(folder, 'one'), 'junction');
  symlinkSync(path.join(folder, 'one'), path.join(folder, 'two'), 'junction');
  assert.equal(await findFile('one/a.txt', folder), null);
  // Links to files, and to a server, need rights that not everybody has.
  try {
    symlinkSync(target, path.join(folder, 'report.pdf'), 'file');
    symlinkSync('\\\\localhost\\c$\\Windows', path.join(folder, 'far'), 'dir');
  } catch {
    return;
  }
  const found = await findFile('report.pdf', folder);
  assert.deepEqual([found.path, await wayToOpen(found)], [target, 'show']);
  assert.equal(await findFile('far/win.ini', folder), null);
  rmSync(root, { recursive: true, force: true });
});

test('a short name is judged by the long one', async (t) => {
  const { folder, put, openIt } = setup();
  const long = put('A very long name.pdfx', BINARY);
  let short = '';
  try {
    short = execFileSync('cmd.exe', ['/d', '/c', `for %I in ("${long}") do @echo %~sI`], { windowsVerbatimArguments: true, encoding: 'utf8' }).trim();
  } catch {
    // Not on Windows.
  }
  if (!/~\d+\.PDF$/i.test(short)) return t.skip('This drive has no short names');
  assert.deepEqual(await openIt(path.win32.basename(short)), [['show', path.join(folder, 'A very long name.pdfx')]]);
});

// ---- Opening it ----

test('nothing that can run is ever handed to its usual program', async () => {
  const { put, openIt } = setup();
  const kinds = {
    program: 'pdf docx xlsx pptx odt rtf epub csv txt log png JPG jpeg gif webp bmp tiff heic svg mp3 wav ogg flac m4a mp4 mov mkv webm html htm',
    show: `exe com scr pif cpl msi msp msix appx jar lnk dll sys ocx iso img vhd vhdx zip 7z rar docm xlsm pptm dotm xlam xll doc xls ppt chm hlp msc class pyc pyz pyw py js bat ps1 vbs reg hta url
      application appref-ms diagcab gadget library-ms search-ms settingcontent-ms theme themepack desktopthemepack ps1xml psc1 rdp scf sct wsf wsh ws jse vbe vb mht mhtml website slk iqy dqy oqy one accde mdb wma wmv asx m3u pls swf xyz`,
    text: `js mjs cjs ts tsx jsx json jsonc md yml yaml toml ini cfg xml css scss py pyw rb php pl lua luau sh bash zsh bat cmd ps1 psm1 psd1 vbs vbe vb jse js wsf wsh ws hta reg inf url lnk scf sct
      c h cpp cs java go rs kt swift sql r tex vue svelte dockerfile gitignore env exe msi jar library-ms search-ms settingcontent-ms xyz`,
  };
  for (const [way, list] of Object.entries(kinds)) {
    for (const kind of list.split(/\s+/)) {
      const file = put(`a file.${kind}`, way === 'text' ? 'words' : BINARY);
      const [[how, first, ...rest], ...more] = await openIt(`a file.${kind}`);
      assert.equal(more.length, 0);
      if (way === 'text') {
        assert.equal(how, 'start', kind);
        assert.match(first, /^(Code|notepad)\.exe$/, kind);
        assert.equal(rest.at(-1), file, kind);
      } else assert.deepEqual([how, first], [way, file], kind);
    }
  }
});

test('names that only look harmless are seen for what they are', async () => {
  const { put, openIt } = setup();
  for (const name of ['report.pdf.exe', 'report.pdf .exe', 'photo.png.lnk', 'song.mp3.js', 'pdf', '.pdf', 'a.txt.scr']) {
    put(name, BINARY);
    assert.equal((await openIt(name))[0][0], 'show', name);
  }
});

test('folders open in Explorer, and one that cannot be opened is shown', async () => {
  const { folder, put, openIt, shell } = setup();
  put('tools.exe\\a.txt');
  put('panel.{21EC2020-3AEA-1069-A2DD-08002B30309D}\\a.txt');
  assert.deepEqual(await openIt('tools.exe'), [['program', path.join(folder, 'tools.exe\\')]]);
  assert.deepEqual(await openIt('panel.{21EC2020-3AEA-1069-A2DD-08002B30309D}'), [['show', path.join(folder, 'panel.{21EC2020-3AEA-1069-A2DD-08002B30309D}')]]);
  assert.deepEqual(await openIt('C:/'), [['program', 'C:\\']]);
  const file = put('a.pdf');
  shell.problem = 'No application is associated with it';
  assert.deepEqual(await openIt('a.pdf'), [['program', file], ['show', file]]);
  await assert.rejects(openIt('gone.pdf'), /not there any more/);
  await assert.rejects(openIt('https://example.com'), /not there any more/);
});

test('text is told by what is in it, and opens at its line', async () => {
  const { folder, put, openIt, shell } = setup();
  put('empty.cfg', '');
  put('mine.code-workspace', '{}'); // text, but VS Code would do more than show it
  put('wide.cfg', Buffer.from('\ufeffwords', 'utf16le'));
  put('polish.cfg', 'zażółć gęślą jaźń');
  put('later.cfg', Buffer.concat([Buffer.from('text'), Buffer.from([0])]));
  for (const [name, way] of [['empty.cfg', 'start'], ['wide.cfg', 'start'], ['polish.cfg', 'start'], ['later.cfg', 'show'], ['mine.code-workspace', 'show']]) assert.equal((await openIt(name))[0][0], way, name);
  put('server.log');
  assert.equal((await openIt('server.log'))[0][0], 'program');
  assert.equal((await openIt('server.log:40'))[0][0], 'start');
  put('scan.pdf', BINARY);
  assert.equal((await openIt('scan.pdf:3'))[0][0], 'program');

  const file = put('app.js');
  const env = { LOCALAPPDATA: 'C:\\L', ProgramFiles: 'C:\\P', SystemRoot: 'C:\\W' };
  const at = (line, column, there) => editorFor({ path: file, line, column }, env, (program) => program === there);
  assert.deepEqual(at(12, 5, 'C:\\L\\Programs\\Microsoft VS Code\\Code.exe'), { program: 'C:\\L\\Programs\\Microsoft VS Code\\Code.exe', args: ['--goto', `${file}:12:5`] });
  assert.deepEqual(at(12, 0, 'C:\\P\\Microsoft VS Code\\Code.exe').args, ['--goto', `${file}:12`]);
  assert.deepEqual(at(0, 0, 'C:\\P\\Microsoft VS Code\\Code.exe').args, ['--goto', file]);
  assert.deepEqual(at(12, 5, ''), { program: 'C:\\W\\System32\\notepad.exe', args: [file] });

  const opened = [];
  await openFile('app.js', folder, { shell: { ...shell, showItemInFolder: (what) => void opened.push(what) }, start: async () => Promise.reject(new Error('not there')) });
  assert.deepEqual(opened, [file]);
});

test('a right click offers to open a file, to show it and to copy where it is', () => {
  const done = [];
  const act = { open: () => done.push('open'), show: () => done.push('show'), copy: () => done.push('copy'), contents: { copy: () => done.push('copy words') } };
  const labels = (menu) => menu.map((entry) => entry.label ?? '-');
  assert.deepEqual(labels(fileMenu({ ...act, selected: false })), ['Open', 'Show in folder', 'Copy path']);
  assert.deepEqual(labels(fileMenu({ ...act, selected: true })), ['Open', 'Show in folder', 'Copy path', '-', 'Copy']);
  for (const entry of fileMenu({ ...act, selected: true })) entry.click?.();
  assert.deepEqual(done, ['open', 'show', 'copy', 'copy words']);
});

// ---- On the page ----

test('the page asks once for all names together, and not again when it draws them again', async () => {
  const asked = [];
  let there = ['a.js', 'b.js:3'];
  let current = 'one';
  const bridge = { findFiles: async (id, names) => (asked.push([id, names]), names.map((name) => (there.includes(name) ? { path: `C:\\chat\\${name.split(':')[0]}`, folder: false } : null))) };
  const links = createFileLinks({ bridge, owner: () => current });
  const place = (name) => {
    const el = { tabIndex: -2, classes: [], classList: { add: (word) => el.classes.push(word) }, setAttribute() {}, hasAttribute: () => false, removeAttribute() {} };
    return { el, name };
  };
  const [first, second] = [{ id: 1 }, { id: 2 }];
  const all = ['a.js', 'npm test', 'https://example.com', 'a.js', 'gone.js'].map(place);
  links.find(first, all);
  links.find(second, [place('b.js:3'), place('a.js')]);
  assert.equal(asked.length, 0);
  await tick(10);
  assert.deepEqual(asked, [['one', ['a.js', 'npm test', 'gone.js', 'b.js:3']]]);
  assert.deepEqual(all.map(({ el }) => el.classes.length), [1, 0, 0, 1, 0]);
  assert.equal(all[0].el.tabIndex, 0);
  assert.equal(fileOf(all[1].el), null);

  const again = place('b.js:3');
  links.find(second, [again]);
  links.find(first, all);
  assert.deepEqual(fileOf(again.el), { path: 'C:\\chat\\b.js', folder: false, id: 'one', name: 'b.js:3', line: 3 });
  assert.deepEqual(placeWords(fileOf(again.el)), ['C:\\chat\\', 'b.js', ', line 3']);
  assert.deepEqual(placeWords({ path: 'C:\\', folder: true }), ['', 'C:\\', '']);
  await tick(10);
  assert.equal(asked.length, 1);

  // Shown anew: the file may be there by now. Another chat in between: its names are not looked for in this one.
  links.forget();
  there = ['gone.js'];
  const late = place('gone.js');
  links.find(first, [late]);
  current = 'two';
  await tick(10);
  assert.equal(asked.length, 1);
  links.find(first, [late]);
  await tick(10);
  assert.deepEqual([asked.at(-1), late.el.classes.length], [['two', ['gone.js']], 1]);

  // More than fit in one question.
  links.find({ id: 3 }, Array.from({ length: 450 }, (_, n) => place(`${n}.js`)));
  await tick(10);
  assert.deepEqual(asked.slice(2).map(([, names]) => names.length), [200, 200, 50]);
});
