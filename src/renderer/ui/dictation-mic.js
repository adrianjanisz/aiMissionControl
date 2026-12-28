// Opens the microphone, and lets go of it again the moment it is not needed.
import { RATE } from './dictation-segments.js';

const PROBLEMS = {
  NotFoundError: 'No microphone was found. Plug one in and try again.',
  NotAllowedError: 'Windows is blocking the microphone. Turn it on in Settings, Privacy, Microphone, then try again.',
  NotReadableError: 'The microphone could not be opened. Another app may be using it. Close that app and try again.',
};

let open = 0;
const listeners = new Set();

/** Calls fn(true) when a microphone is about to listen and fn(false) when it has been let go of. */
export function onMicrophone(fn) {
  listeners.add(fn);
}

function count(by) {
  open += by;
  for (const fn of listeners) fn(open > 0);
}

/**
 * onSound(samples) gets 32 ms at a time, 16,000 samples a second. onLost() is called when the microphone is unplugged.
 * Fails with a sentence that can be shown.
 */
export async function openMicrophone({ onSound, onLost }) {
  let stream = null;
  let context = null;
  let held = true;
  function release() {
    if (held) count(-1);
    held = false;
    for (const track of stream?.getTracks() ?? []) track.stop();
    if (context && context.state !== 'closed') context.close();
  }

  count(1);
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    context = new AudioContext({ sampleRate: RATE });
    await context.audioWorklet.addModule('/ui/dictation-worklet.js');
    await context.resume();
  } catch (reason) {
    release();
    throw new Error(PROBLEMS[reason.name] ?? 'The microphone could not be started. Try again.', { cause: reason });
  }

  const node = new AudioWorkletNode(context, 'microphone', { numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' });
  let over = () => {};
  node.port.onmessage = ({ data }) => (data ? onSound(data) : over());
  context.createMediaStreamSource(stream).connect(node);
  stream.getAudioTracks()[0].addEventListener('ended', () => onLost());

  return {
    /** Resolves when the last bit of sound has been handed over. */
    close() {
      return new Promise((done) => {
        over = () => {
          release();
          done();
        };
        node.port.postMessage('stop');
        setTimeout(over, 100);
      });
    },
    drop: release,
  };
}
