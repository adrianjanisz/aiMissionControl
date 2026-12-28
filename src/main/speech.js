// Fetches the speech-to-text model for dictation, once. After that it runs on this computer and nothing leaves it.
// No Electron in here, so it can be tested with plain Node.
import { createHash } from 'node:crypto';
import { createReadStream, statSync } from 'node:fs';
import { mkdir, open, rename, rm, statfs } from 'node:fs/promises';
import path from 'node:path';

// Pinned to one version, and every file is checked against these numbers before it is used.
const SOURCE = 'https://huggingface.co/onnx-community/whisper-small.en/resolve/482fb8ba081b6e906f92efe103622316b2a0cc69/';
export const FILES = [
  { name: 'config.json', size: 2_203, sha256: '8825c4174cb86f94d9fa67614942f8aa17bfbbdf2fae5426d4adfd0bc5893c43' },
  { name: 'generation_config.json', size: 1_956, sha256: '5490747ca976d6b3765280a0697d66489020c2afa6e754244d9cd093e1639331' },
  { name: 'preprocessor_config.json', size: 339, sha256: 'a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d' },
  { name: 'tokenizer_config.json', size: 282_662, sha256: '93879c3dccdd4b976f709acd85b44778873f30c275e67026f30ca1e4c975230c' },
  { name: 'tokenizer.json', size: 2_405_679, sha256: '5eb60cec1e77aeeb6869a2bb5a8e01a84c3fe5d072d75369343021fe6f5310d0' },
  { name: 'onnx/encoder_model_fp16.onnx', size: 176_607_756, sha256: '719a2f2d4450fef5bba1cf9df585336ddd1fddcf2ed0011a274d89609b25ccd2' },
  { name: 'onnx/decoder_model_merged_q4.onnx', size: 233_146_255, sha256: '86a8c61d69876771dda2717b6f7037deb4f55dbc54fac9d6c13520036e4ba88f' },
];

const UPDATE_EVERY = 200; // ms between progress updates

class Problem extends Error {}

const sizeOf = (file) => statSync(file, { throwIfNoEntry: false })?.size ?? 0;

async function sha256(file, signal) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file, { signal, highWaterMark: 1 << 20 })) hash.update(chunk);
  return hash.digest('hex');
}

/** One plain sentence for whatever went wrong. */
function explain(error) {
  if (error instanceof Problem) return error.message;
  const code = error?.code ?? error?.cause?.code;
  if (code === 'ENOSPC') return 'Your disk is full. Free up some space and try again.';
  if (['EACCES', 'EPERM', 'EROFS', 'EBUSY'].includes(code)) return 'Windows would not let the app save the download. Try again.';
  return 'The download stopped. Check your internet connection and try again.';
}

export class Speech {
  #files;
  #fetch;
  #patience;
  #total;
  #state = { state: 'missing', progress: 0, message: '' };
  #run = null; // stops the download that is on its way
  #done = Promise.resolve(); // settles once the last download has let go of its files
  #toldAt = 0;

  /** `patience` is how long to wait, in ms, when the server goes quiet. */
  constructor({ dir, onChange = () => {}, fetch = globalThis.fetch, files = FILES, patience = 30_000 }) {
    this.dir = dir;
    this.onChange = onChange;
    this.#files = files;
    this.#fetch = fetch;
    this.#patience = patience;
    this.#total = files.reduce((sum, file) => sum + file.size, 0);
  }

  get current() {
    // Looked up each time, because the files can be deleted while the app is open.
    if (this.#state.state === 'missing' || this.#state.state === 'ready') {
      const ready = this.#files.every((file) => sizeOf(this.#path(file)) === file.size);
      this.#state = { state: ready ? 'ready' : 'missing', progress: ready ? 1 : 0, message: '' };
    }
    return { ...this.#state, size: this.#total };
  }

  /** Settles when it is over, however it went. The result is in `current`. */
  download() {
    if (this.#run || this.current.state === 'ready') return this.#done;
    const run = (this.#run = new AbortController());
    this.#tell('downloading', this.#progress());
    this.#done = this.#done.then(() => this.#fetchAll(run));
    return this.#done;
  }

  /** What has arrived so far is kept, so the next download carries on from there. */
  cancel() {
    if (!this.#run && this.#state.state !== 'failed') return;
    this.#run?.abort();
    this.#run = null;
    this.#tell('missing', 0);
  }

  #path(file) {
    return path.join(this.dir, ...file.name.split('/'));
  }

  #progress() {
    const have = (file) => (sizeOf(this.#path(file)) === file.size ? file.size : Math.min(file.size, sizeOf(`${this.#path(file)}.part`)));
    return this.#files.reduce((sum, file) => sum + have(file), 0) / this.#total;
  }

  #tell(state, progress, message = '') {
    this.#state = { state, progress, message };
    this.#toldAt = performance.now();
    this.onChange(this.current);
  }

  async #fetchAll(run) {
    if (run.signal.aborted) return;
    try {
      await mkdir(this.dir, { recursive: true });
      const { bavail, bsize } = await statfs(this.dir);
      if (bavail * bsize < this.#total * (1 - this.#progress())) throw new Problem('There is not enough free space on your disk. Free up some and try again.');
      let before = 0;
      for (const file of this.#files) {
        await this.#fetchOne(file, run.signal, (bytes) => {
          if (performance.now() - this.#toldAt >= UPDATE_EVERY) this.#tell('downloading', (before + bytes) / this.#total);
        });
        before += file.size;
      }
      if (this.#run === run) this.#tell('ready', 1);
    } catch (error) {
      // A cancelled download has already been reported.
      if (this.#run === run) this.#tell('failed', 0, explain(error));
    } finally {
      if (this.#run === run) this.#run = null;
    }
  }

  async #fetchOne(file, signal, onBytes) {
    const target = this.#path(file);
    if (sizeOf(target) === file.size) return;
    const part = `${target}.part`;
    await mkdir(path.dirname(target), { recursive: true });
    if (sizeOf(part) > file.size) await rm(part);
    if (sizeOf(part) < file.size) await this.#receive(file, part, signal, onBytes);
    signal.throwIfAborted();
    if (sizeOf(part) < file.size) throw new Error('The connection closed early.');
    if (sizeOf(part) !== file.size || (await sha256(part, signal)) !== file.sha256) {
      await rm(part, { force: true });
      throw new Problem('The download arrived damaged. Try again.');
    }
    signal.throwIfAborted();
    await rename(part, target);
  }

  async #receive(file, part, signal, onBytes) {
    const quiet = new AbortController();
    let timer = 0;
    const wait = () => {
      clearTimeout(timer);
      timer = setTimeout(() => quiet.abort(new Error('The server went quiet.')), this.#patience);
    };
    let output = null;
    try {
      wait();
      let have = sizeOf(part);
      const response = await this.#fetch(SOURCE + file.name, {
        // Only the bytes that are still missing, and not squeezed, so that sizes add up.
        headers: { 'accept-encoding': 'identity', ...(have ? { range: `bytes=${have}-` } : {}) },
        signal: AbortSignal.any([signal, quiet.signal]),
      });
      if (!response.ok) throw new Problem(`The download site answered with an error (${response.status}). Try again later.`);
      if (response.status !== 206) have = 0; // it sends the whole file again
      output = await open(part, have ? 'a' : 'w');
      for await (const chunk of response.body) {
        signal.throwIfAborted();
        wait();
        await output.writeFile(chunk);
        onBytes((have += chunk.length));
        if (have > file.size) break; // not the file we asked for
      }
    } finally {
      clearTimeout(timer);
      await output?.close();
    }
  }
}
