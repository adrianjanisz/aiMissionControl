// Runs on the audio thread and hands the microphone's sound to the page, 32 ms at a time.
class Microphone extends AudioWorkletProcessor {
  #sound = new Float32Array(512);
  #count = 0;
  #open = true;

  constructor() {
    super();
    // Any message means stop: send what is left, then say so.
    this.port.onmessage = () => {
      this.#open = false;
      this.port.postMessage(this.#sound.slice(0, this.#count));
      this.port.postMessage(null);
    };
  }

  process([[channel]]) {
    for (let n = 0; this.#open && n < (channel?.length ?? 0); n++) {
      this.#sound[this.#count++] = channel[n];
      if (this.#count < this.#sound.length) continue;
      this.port.postMessage(this.#sound.slice());
      this.#count = 0;
    }
    return this.#open;
  }
}

registerProcessor('microphone', Microphone);
