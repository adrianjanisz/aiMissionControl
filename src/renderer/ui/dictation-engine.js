// The speech model, shared by every message box. Loaded on first use, kept warm, and freed after a few quiet minutes.
const QUIET = 5 * 60_000;

let worker = null;
let ready = null; // resolves to 'webgpu' or 'wasm' once the model is loaded
let device = '';
let serial = 0;
let timer = 0;
const jobs = new Map(); // id -> { samples, after, resolve, reject, retried }

function free() {
  clearTimeout(timer);
  worker?.terminate();
  worker = ready = null;
  device = '';
}

function rest() {
  clearTimeout(timer);
  timer = setTimeout(() => (jobs.size ? rest() : free()), QUIET);
}

/** The model stopped working. What was waiting gets one more try with a fresh one. */
function broke(reason) {
  free();
  for (const [id, job] of jobs) {
    if (job.retried) {
      jobs.delete(id);
      job.reject(reason);
    } else {
      job.retried = true;
      send(id, job);
    }
  }
}

function start() {
  if (worker) return;
  const mine = (worker = new Worker(new URL('./dictation-worker.js', import.meta.url), { type: 'module' }));
  ready = new Promise((resolve, reject) => {
    const fail = (message) => {
      const reason = new Error(message || 'The speech model could not be started.');
      reject(reason);
      if (worker === mine) broke(reason);
    };
    mine.addEventListener('error', (event) => fail(event.message));
    mine.addEventListener('message', ({ data }) => {
      if (data.type === 'ready') resolve((device = data.device));
      else if (data.type === 'broken') fail(data.message);
      else if (data.type === 'lost') fail(data.message);
      else {
        jobs.get(data.id)?.resolve(data);
        jobs.delete(data.id);
      }
    });
  });
  ready.catch(() => {}); // told to whoever asks for text
}

function send(id, job) {
  start();
  worker.postMessage({ id, samples: job.samples, after: job.after });
}

/** Starts loading, so the model is there by the time the first words are. Resolves once it is. */
export function warm() {
  start();
  rest();
  return ready;
}

/** Writes down up to 30 seconds of sound. Resolves to { text, silence, sureness }. */
export function transcribe(samples, { after = '' } = {}) {
  rest();
  return new Promise((resolve, reject) => {
    const id = ++serial;
    const job = { samples, after, resolve, reject, retried: false };
    jobs.set(id, job);
    send(id, job);
  });
}

export const engine = {
  /** True once the model is loaded. */
  get isReady() {
    return device !== '';
  },
  /** False on a computer without a usable graphics card, where writing takes about as long as speaking did. */
  get isFast() {
    return device === 'webgpu';
  },
  free,
};
