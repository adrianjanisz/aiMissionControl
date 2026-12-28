// Runs Whisper, the speech-to-text model, on this PC, away from the page so the page never waits for it.
import { AutoFeatureExtractor, AutoTokenizer, WhisperForConditionalGeneration, env } from '/vendor/transformers/transformers.web.min.js';

const RATE = 16_000;
const ORT = '/vendor/onnxruntime/ort-wasm-simd-threaded.asyncify';

// Everything comes from the app's own files. Nothing is ever fetched from, or sent to, the internet.
env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = '/';
env.useBrowserCache = false;
env.useWasmCache = false;
env.fetch = (url, options) => {
  const { protocol, host } = new URL(url, location.href);
  if (protocol !== location.protocol || host !== location.host) throw new Error('Only the app’s own files can be read.');
  return fetch(url, options);
};
env.backends.onnx.wasm.wasmPaths = { mjs: `${ORT}.mjs`, wasm: `${ORT}.wasm` };

let model = null;
let tokenizer = null;
let listen = null; // sound to the picture of it that the model reads
let special = null; // the numbers of the tokens that steer the model

async function pickDevice() {
  const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
  return adapter?.features.has('shader-f16') ? 'webgpu' : 'wasm';
}

async function load() {
  const device = await pickDevice();
  const [words, features, whisper] = await Promise.all([
    AutoTokenizer.from_pretrained('speech'),
    AutoFeatureExtractor.from_pretrained('speech'),
    WhisperForConditionalGeneration.from_pretrained('speech', { device, dtype: { encoder_model: 'fp16', decoder_model_merged: 'q4' } }),
  ]);
  tokenizer = words;
  listen = features;
  model = whisper;
  const settings = model.generation_config;
  special = {
    end: settings.eos_token_id,
    start: settings.decoder_start_token_id,
    earlier: settings.prev_sot_token_id,
    untimed: settings.no_timestamps_token_id,
    silence: settings.no_timestamps_token_id - 1,
    never: settings.suppress_tokens,
    notFirst: settings.begin_suppress_tokens,
  };
  // steer() does this part, because it has to see the scores before anything is taken out.
  settings.suppress_tokens = settings.begin_suppress_tokens = settings.forced_decoder_ids = null;
  // The first run prepares the graphics card, so it is done before there is anything to write.
  if (device === 'webgpu') await transcribe(new Float32Array(RATE), '');
  return device;
}

/** The share of the total that the highest score has, and the share of `token`. */
function odds(scores, token = -1) {
  let top = -Infinity;
  for (let n = 0; n < scores.length; n++) if (scores[n] > top) top = scores[n];
  let sum = 0;
  for (let n = 0; n < scores.length; n++) if (scores[n] > top - 20) sum += Math.exp(scores[n] - top);
  return { best: 1 / sum, token: token < 0 ? 0 : Math.exp(scores[token] - top) / sum };
}

/** Keeps the model to plain words, and notes how sure it is and whether it hears speech at all. */
function steer(length, found) {
  return (ids, logits) => {
    const scores = logits.data;
    const step = ids[0].length - length;
    if (step === 0) {
      found.silence = odds(scores, special.silence).token;
      scores.fill(-Infinity);
      scores[special.untimed] = 0;
      return logits;
    }
    scores.fill(-Infinity, special.end + 1);
    for (const id of special.never) scores[id] = -Infinity;
    if (step === 1) for (const id of special.notFirst) scores[id] = -Infinity;
    found.logs += Math.log(odds(scores).best);
    found.count++;
    return logits;
  };
}

async function transcribe(samples, after) {
  const { input_features: inputs } = await listen(samples);
  // The end of what was said before, so that this carries on in the same way.
  const context = after ? tokenizer.encode(` ${after.slice(-300).trim()}`, { add_special_tokens: false }).slice(-100) : [];
  const start = [...(context.length ? [special.earlier, ...context] : []), special.start];
  const found = { silence: 0, logs: 0, count: 0 };
  const output = await model.generate({
    inputs,
    decoder_input_ids: start,
    // Nobody says more than about eight tokens a second, so a model that got stuck is stopped early.
    max_new_tokens: Math.min(220, Math.ceil(8 * (samples.length / RATE)) + 12),
    logits_processor: [steer(start.length, found)],
  });
  const ids = output.tolist()[0].slice(start.length).map(Number);
  return {
    text: tokenizer.decode(ids, { skip_special_tokens: true }).trim(),
    silence: found.silence,
    sureness: Math.exp(found.logs / Math.max(1, found.count)),
    finished: ids.at(-1) === special.end,
  };
}

const ready = load();
ready.then(
  (device) => postMessage({ type: 'ready', device }),
  (error) => postMessage({ type: 'broken', message: String(error?.message ?? error) }),
);

let last = Promise.resolve();
self.addEventListener('message', ({ data: { id, samples, after } }) => {
  last = last.then(async () => {
    try {
      await ready;
      postMessage({ type: 'text', id, ...(await transcribe(samples, after)) });
    } catch (error) {
      postMessage({ type: 'lost', id, message: String(error?.message ?? error) });
    }
  });
});
