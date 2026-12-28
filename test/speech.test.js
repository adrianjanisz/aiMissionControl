import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, afterEach, before, beforeEach, mock, test } from 'node:test';
import { FILES, Speech } from '../src/main/speech.js';
import { RATE, createSegments } from '../src/renderer/ui/dictation-segments.js';
import { append, fit, tidy } from '../src/renderer/ui/dictation-text.js';
import { createWriter } from '../src/renderer/ui/dictation-writer.js';

// ---- The download, against a small server on this computer ----

const bodies = { 'config.json': randomBytes(900), 'onnx/model.onnx': randomBytes(400_000) };
const files = Object.entries(bodies).map(([name, body]) => ({ name, size: body.length, sha256: createHash('sha256').update(body).digest('hex') }));
const total = files.reduce((sum, file) => sum + file.size, 0);

let server;
let requests; // [name, range]
let serve; // what the server does with a request, or null for the normal thing
let dir;

before(async () => {
  server = createServer(async (request, response) => {
    if (request.url.startsWith('/from/')) {
      response.writeHead(302, { location: request.url.replace('/from/', '/file/') }).end();
      return;
    }
    const name = request.url.slice('/file/'.length);
    const start = Number(/^bytes=(\d+)-$/.exec(request.headers.range ?? '')?.[1] ?? 0);
    requests.push([name, start]);
    if (serve?.(name, start, response, request)) return;
    response.writeHead(start ? 206 : 200, { 'content-length': bodies[name].length - start });
    response.end(bodies[name].subarray(start));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
});
after(() => server.close());
beforeEach(async () => {
  requests = [];
  serve = null;
  dir = await mkdtemp(path.join(tmpdir(), 'speech-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

/** Goes to the test server instead, by way of a redirect like the real one. */
const local = (url, options) => fetch(`http://127.0.0.1:${server.address().port}/from/${url.split(/\/resolve\/[^/]+\//)[1]}`, options);

function setUp(options = {}) {
  const seen = [];
  const speech = new Speech({ dir, files, fetch: local, onChange: (now) => seen.push(now), ...options });
  return { speech, seen };
}

test('the real file list is complete and pinned', () => {
  assert.equal(FILES.length, 7);
  assert.equal(FILES.reduce((sum, file) => sum + file.size, 0), 412_446_850);
  for (const file of FILES) assert.match(file.sha256, /^[0-9a-f]{64}$/);
});

test('downloads, checks and keeps every file', async () => {
  const { speech, seen } = setUp();
  assert.deepEqual(speech.current, { state: 'missing', progress: 0, message: '', size: total });
  await speech.download();
  assert.equal(speech.current.state, 'ready');
  for (const { name } of files) assert.deepEqual(await readFile(path.join(dir, name)), bodies[name]);
  assert.equal(existsSync(path.join(dir, 'onnx/model.onnx.part')), false);
  assert.equal(seen[0].state, 'downloading');
  assert.equal(seen.at(-1).progress, 1);

  await speech.download();
  assert.equal(requests.length, 2, 'does not download again');
  await rm(path.join(dir, 'config.json'));
  assert.equal(speech.current.state, 'missing', 'notices a deleted file');
});

test('carries on where an earlier download stopped', async () => {
  await mkdir(path.join(dir, 'onnx'), { recursive: true });
  await writeFile(path.join(dir, 'onnx/model.onnx.part'), bodies['onnx/model.onnx'].subarray(0, 150_000));
  const { speech, seen } = setUp();
  await speech.download();
  assert.equal(speech.current.state, 'ready');
  assert.deepEqual(requests.at(-1), ['onnx/model.onnx', 150_000]);
  assert.ok(seen[0].progress > 0.3);
});

test('starts the file over when the server cannot carry on', async () => {
  await mkdir(path.join(dir, 'onnx'), { recursive: true });
  await writeFile(path.join(dir, 'onnx/model.onnx.part'), randomBytes(1000));
  serve = (name, _start, response) => response.writeHead(200).end(bodies[name]);
  const { speech } = setUp();
  await speech.download();
  assert.equal(speech.current.state, 'ready');
});

test('throws a damaged file away and gets it right the next time', async () => {
  serve = (name, _start, response) => name === 'onnx/model.onnx' && response.writeHead(200).end(randomBytes(400_000));
  const { speech } = setUp();
  await speech.download();
  assert.equal(speech.current.state, 'failed');
  assert.match(speech.current.message, /damaged/);
  assert.equal(existsSync(path.join(dir, 'onnx/model.onnx')), false);
  assert.equal(existsSync(path.join(dir, 'onnx/model.onnx.part')), false);
  serve = null;
  await speech.download();
  assert.equal(speech.current.state, 'ready');
});

test('cancelling keeps what has arrived, and the next download uses it', async () => {
  let sent;
  const halfway = new Promise((done) => (sent = done));
  serve = (name, _start, response) => {
    if (name !== 'onnx/model.onnx') return false;
    response.writeHead(200);
    response.write(bodies[name].subarray(0, 100_000), sent);
    return true;
  };
  const { speech, seen } = setUp();
  const over = speech.download();
  await halfway;
  while (!existsSync(path.join(dir, 'onnx/model.onnx.part')) || (await readFile(path.join(dir, 'onnx/model.onnx.part'))).length < 100_000) {
    await new Promise((done) => setTimeout(done, 5));
  }
  speech.cancel();
  assert.equal(speech.current.state, 'missing');
  await over;
  assert.equal(seen.at(-1).state, 'missing');
  serve = null;
  await speech.download();
  assert.equal(speech.current.state, 'ready');
  assert.deepEqual(requests.at(-1), ['onnx/model.onnx', 100_000]);
});

test('says so when there is no internet, the server is quiet, or it answers with an error', async () => {
  const offline = async () => {
    throw new TypeError('fetch failed', { cause: Object.assign(new Error('x'), { code: 'ENOTFOUND' }) });
  };
  const first = setUp({ fetch: offline }).speech;
  await first.download();
  assert.deepEqual([first.current.state, first.current.message], ['failed', 'The download stopped. Check your internet connection and try again.']);
  first.cancel();
  assert.equal(first.current.state, 'missing');

  serve = () => true; // never answers
  const second = setUp({ patience: 60 }).speech;
  await second.download();
  assert.match(second.current.message, /Check your internet connection/);
  server.closeAllConnections();

  serve = (_name, _start, response) => response.writeHead(503).end();
  const third = setUp().speech;
  await third.download();
  assert.match(third.current.message, /answered with an error \(503\)/);
});

test('does not start when the disk is too full', async () => {
  const { speech } = setUp({ files: [{ name: 'huge', size: 1e16, sha256: '' }] });
  await speech.download();
  assert.match(speech.current.message, /not enough free space/);
  assert.equal(requests.length, 0);
});

// ---- Finding speech and cutting it up ----

const quiet = (seconds) => new Float32Array(Math.round(seconds * RATE));
const voice = (seconds, volume = 0.2) => Float32Array.from({ length: Math.round(seconds * RATE) }, (_, n) => volume * Math.sin(n / 5));
const speak = (...parts) => {
  const pieces = [];
  const segments = createSegments({ onPiece: (piece) => pieces.push(piece) });
  for (const part of parts) for (let at = 0; at < part.length; at += 500) segments.push(part.subarray(at, at + 500));
  segments.finish();
  return pieces.map(({ samples, voiced, overlap }) => ({ length: samples.length / RATE, voiced, overlap }));
};

test('hears nothing in silence, hiss or a click', () => {
  const hiss = Float32Array.from({ length: 5 * RATE }, (_, n) => 0.01 * Math.sin(n * n));
  assert.deepEqual(speak(quiet(5)), []);
  assert.deepEqual(speak(hiss), []);
  assert.deepEqual(speak(quiet(1), voice(0.05), quiet(1)), []);
});

test('keeps a little quiet around the words, and shortens long pauses', () => {
  const [short] = speak(quiet(2), voice(1), quiet(3));
  assert.ok(short.length > 1.5 && short.length < 1.9, `${short.length}`);
  const [paused] = speak(quiet(1), voice(1), quiet(1.8), voice(1), quiet(1));
  assert.ok(paused.length > 2.8 && paused.length < 3.8, `${paused.length}`);
});

test('cuts long speech inside a pause, and only repeats sound when there was none', () => {
  const sentences = Array.from({ length: 8 }, () => [voice(4), quiet(0.7)]).flat();
  const pieces = speak(quiet(1), ...sentences);
  assert.ok(pieces.length >= 2 && pieces.every((piece) => piece.length < 26 && !piece.overlap));
  assert.ok(Math.abs(pieces.reduce((sum, piece) => sum + piece.voiced, 0) - 32) < 1);

  const nonStop = speak(quiet(1), voice(60));
  assert.ok(nonStop.length >= 3 && nonStop.every((piece) => piece.length <= 25.1));
  assert.deepEqual(nonStop.map((piece) => piece.overlap), nonStop.map((_, n) => n > 0));
});

// ---- Text ----

test('drops what the model makes up, but not what was said', () => {
  assert.equal(tidy('[BLANK_AUDIO]'), '');
  assert.equal(tidy(' (music) '), '');
  assert.equal(tidy('♪ la la ♪'), '');
  assert.equal(tidy('Thank you.', { silence: 0.5, sureness: 0.6, voiced: 0.4 }), '');
  assert.equal(tidy('Thank you.', { silence: 0.003, sureness: 0.82, voiced: 0.6 }), 'Thank you.');
  assert.equal(tidy('So', { silence: 0.77, sureness: 0.15, voiced: 3 }), '');
  assert.equal(tidy('Call the function (the second one).'), 'Call the function (the second one).');
  assert.equal(tidy('and then we go and then we go and then we go and then we go and then we go home'), 'and then we go home');
  assert.equal(tidy('No, no, no, that is wrong.'), 'No, no, no, that is wrong.');
});

test('joins pieces without losing or doubling words', () => {
  assert.equal(append('', 'One.'), 'One.');
  assert.equal(append('One.', 'Two.'), 'One. Two.');
  assert.equal(append('It went to the.', 'end of it.'), 'It went to the end of it.');
  assert.equal(append('we watched the ring of fire.', 'ring of fire that never stops', true), 'we watched the ring of fire that never stops');
  assert.equal(append('we watched the ring of fi', 'of fire that never stops', true), 'we watched the ring of fire that never stops');
  assert.equal(append('nothing here is alike', 'something else follows', true), 'nothing here is alike something else follows');
});

test('fits the words around the caret', () => {
  assert.equal(fit('Hello there.', '', ''), 'Hello there.');
  assert.equal(fit('Two.', 'One.', 'Three.'), ' Two. ');
  assert.equal(fit('Two.', 'One. ', ' Three.'), 'Two.');
  assert.equal(fit('Please open it.', 'Tell me', ' and stop'), ' please open it');
  assert.equal(fit('Paris.', 'I went to ', ''), 'Paris.');
  assert.equal(fit('I agree.', 'Yes,', ''), ' I agree.');
  assert.equal(fit('New line.', 'First line\n', ''), 'New line.');
  assert.equal(fit('this one', 'open (', ')'), 'this one');
});

// ---- Writing while someone speaks ----

/** Pretends to be the model: says how many seconds of voice it was given. */
function fakeModel({ fail = 0, delay = 0 } = {}) {
  const calls = [];
  return {
    calls,
    transcribe: async (samples, { after }) => {
      calls.push(after);
      if (delay) await new Promise((done) => setTimeout(done, delay));
      if (fail-- > 0) throw new Error('lost');
      return { text: `Part ${Math.round(samples.reduce((sum, value) => sum + (value !== 0), 0) / RATE)}.`, silence: 0, sureness: 1 };
    },
  };
}

async function dictate(writer, ...parts) {
  for (const part of parts) {
    for (let at = 0; at < part.length; at += 512) {
      writer.push(part.subarray(at, at + 512));
      if (at % 8192 === 0) await new Promise((done) => setImmediate(done));
    }
  }
}

test('shows words while speaking and settles them at pauses', async () => {
  const model = fakeModel();
  const seen = [];
  const writer = createWriter({ ...model, before: 'Hi.', onText: (settled, open) => seen.push([settled, open]) });
  await dictate(writer, quiet(1), voice(4), quiet(3), voice(2), quiet(1.5));
  assert.equal(await writer.finish(), 'Part 4. Part 2.');
  assert.ok(seen.some(([settled, open]) => settled === '' && open.startsWith('Part')));
  assert.ok(seen.some(([settled, open]) => settled === 'Part 4.' && open === 'Part 2.'));
  assert.equal(model.calls[0], 'Hi.');
  assert.equal(model.calls.at(-1), 'Hi. Part 4.');
  const asked = model.calls.length;
  assert.equal(await writer.finish(), 'Part 4. Part 2.');
  assert.equal(model.calls.length, asked, 'does not write the same piece twice');
});

test('nothing said gives nothing, and a stopped writer stays quiet', async () => {
  const model = fakeModel();
  const writer = createWriter(model);
  await dictate(writer, quiet(4));
  assert.equal(await writer.finish(), '');
  assert.equal(model.calls.length, 0);

  const seen = [];
  const slow = createWriter({ ...fakeModel({ delay: 30 }), onText: (...text) => seen.push(text) });
  await dictate(slow, quiet(1), voice(3));
  slow.stop();
  await new Promise((done) => setTimeout(done, 60));
  assert.deepEqual(seen, []);
});

test('a hiccup while speaking loses nothing', async () => {
  const model = fakeModel({ fail: 1 });
  const writer = createWriter(model);
  await dictate(writer, quiet(1), voice(4), quiet(3), voice(2), quiet(0.5));
  assert.equal(await writer.finish(), 'Part 4. Part 2.');
  const broken = createWriter(fakeModel({ fail: 99 }));
  await dictate(broken, quiet(1), voice(4), quiet(1));
  await assert.rejects(broken.finish(), /lost/);
});

test('the model gets a second try when it breaks, and is freed when it is not used', async () => {
  const workers = [];
  globalThis.Worker = class extends EventTarget {
    constructor() {
      super();
      workers.push(this);
    }
    say(data) {
      this.dispatchEvent(new MessageEvent('message', { data }));
    }
    postMessage(job) {
      this.job = job;
    }
    terminate() {
      this.gone = true;
    }
  };
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { engine, transcribe, warm } = await import('../src/renderer/ui/dictation-engine.js');
    const ready = warm();
    workers[0].say({ type: 'ready', device: 'webgpu' });
    assert.equal(await ready, 'webgpu');
    assert.ok(engine.isReady && engine.isFast);

    const text = transcribe(quiet(1));
    workers[0].say({ type: 'lost', id: workers[0].job.id, message: 'device lost' });
    assert.ok(workers[0].gone);
    workers[1].say({ type: 'ready', device: 'webgpu' });
    workers[1].say({ type: 'text', id: workers[1].job.id, text: 'Hello.' });
    assert.equal((await text).text, 'Hello.');

    const never = transcribe(quiet(1));
    workers[1].say({ type: 'lost', id: workers[1].job.id, message: 'device lost' });
    workers[2].say({ type: 'broken', message: 'no memory' });
    await assert.rejects(never, /no memory/);

    warm();
    assert.equal(workers.length, 4);
    mock.timers.tick(4 * 60_000);
    assert.ok(!workers[3].gone);
    mock.timers.tick(2 * 60_000);
    assert.ok(workers[3].gone && !engine.isReady);
  } finally {
    mock.timers.reset();
    delete globalThis.Worker;
  }
});
