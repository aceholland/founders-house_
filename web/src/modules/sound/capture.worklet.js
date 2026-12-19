/*
 * Adapted from vortex24nair/HaptiListen frontend/pcm-worklet.js (MIT).
 * Copyright (c) 2026 Ishan Nair. See licenses/HaptiListen-MIT.txt.
 * Send mono float blocks only to the local classifier, with no audio output.
 */
class LocalSoundInput extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = Math.round(sampleRate / 10);
    this.samples = new Float32Array(this.size);
    this.filled = 0;
  }
  process(inputs) {
    const mono = inputs[0]?.[0];
    if (!mono) return true;
    for (const sample of mono) {
      this.samples[this.filled++] = sample;
      if (this.filled === this.size) {
        this.port.postMessage(this.samples, [this.samples.buffer]);
        this.samples = new Float32Array(this.size);
        this.filled = 0;
      }
    }
    return true;
  }
}
registerProcessor('local-sound-input', LocalSoundInput);
