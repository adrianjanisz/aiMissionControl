// Plays the background music, round and round. It fades instead of jumping, and rests while nobody can hear it.

export const THEME = '/music/theme.ogg';
// The file has a second more at both ends, and flows from `end` back into `start`. See tools/music.mjs.
const LOOP = { start: 1, end: 180.2 };

// How quickly the volume follows, in seconds. After three times this long it is as good as there.
const FIRST = 1.6;
const FOLLOW = 0.06;
const HUSH = 0.08;
const RETURN = 0.7;
const SWAP = 0.3;

// How far it steps back while an agent makes a sound.
const DIP = { volume: 0.4, down: 0.06, up: 0.5 };

/** onProblem(address) is called when a song cannot be played. */
export function createPlayer({ onProblem }) {
  const context = new AudioContext({ latencyHint: 'playback' });
  const out = new GainNode(context, { gain: 0 });
  const dip = new GainNode(context);
  out.connect(dip).connect(context.destination);

  let wanted = THEME;
  let volume = 0; // 0 to 1, as on the slider
  let hushed = false;
  let playing = null;
  let resting = 0;
  let heard = false;

  /** Something to listen to. `start` and `rest` can be called again and again, `end` once. */
  function open(address) {
    const fader = new GainNode(context);
    fader.connect(out);
    let ended = false;
    let begin = () => {};
    let rest = () => {};
    let stop = () => {};
    const fail = () => !ended && onProblem(address);

    if (address === THEME) {
      // Held in memory, because only that way does it go round without the smallest gap.
      fetch(address)
        .then((reply) => reply.arrayBuffer())
        .then((data) => context.decodeAudioData(data))
        .then((buffer) => {
          if (ended) return;
          const source = new AudioBufferSourceNode(context, { buffer, loop: true, loopStart: LOOP.start, loopEnd: LOOP.end });
          source.connect(fader);
          source.start(0, LOOP.start);
          stop = () => source.stop();
        })
        .catch(fail);
    } else {
      const element = new Audio(address);
      element.loop = true;
      element.addEventListener('error', fail);
      context.createMediaElementSource(element).connect(fader);
      begin = () => element.play().catch(() => {}); // a real problem arrives as an error event
      rest = () => element.pause();
      stop = () => {
        element.pause();
        element.removeAttribute('src');
        element.load();
      };
    }

    return {
      address,
      start: () => begin(),
      rest: () => rest(),
      end() {
        ended = true;
        fader.gain.setTargetAtTime(0, context.currentTime, SWAP);
        setTimeout(() => {
          stop();
          fader.disconnect();
        }, SWAP * 5000);
      },
    };
  }

  function update(pace) {
    const loud = hushed ? 0 : volume ** 2; // ears hear in steps like these
    clearTimeout(resting);
    out.gain.setTargetAtTime(loud, context.currentTime, pace);
    if (loud === 0) {
      resting = setTimeout(() => {
        playing?.rest();
        context.suspend();
      }, pace * 6000);
      return;
    }
    context.resume();
    if (playing?.address !== wanted) {
      playing?.end();
      playing = open(wanted);
    }
    playing.start();
  }

  return {
    context,
    out,
    setVolume(next) {
      if (next === volume) return;
      volume = next;
      update(heard ? FOLLOW : FIRST);
      heard ||= volume > 0;
    },
    /** A little quieter for this many seconds. */
    makeRoom(seconds) {
      if (context.state !== 'running') return;
      const now = context.currentTime;
      dip.gain.cancelScheduledValues(now);
      dip.gain.setTargetAtTime(DIP.volume, now, DIP.down);
      dip.gain.setTargetAtTime(1, now + seconds, DIP.up);
    },
    /** Silent for as long as someone is dictating, or the window is closed to the tray. */
    setHushed(next) {
      if (next === hushed) return;
      hushed = next;
      update(hushed ? HUSH : RETURN);
    },
    play(address) {
      wanted = address;
      update(FOLLOW);
    },
  };
}
