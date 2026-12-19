/*
 * Local windowing and input level adapted from vortex24nair/HaptiListen
 * backend/audio.py and frontend/app.js, MIT. Copyright (c) 2026 Ishan Nair.
 * See licenses/HaptiListen-MIT.txt. No audio samples are persisted or sent.
 */
export class SoundWindow {
  private samples: Float32Array;
  private written = 0;
  private needed: number;

  constructor(rate: number) {
    this.samples = new Float32Array(Math.ceil(0.975 * rate));
    this.needed = this.samples.length;
  }

  push(block: Float32Array) {
    for (const sample of block) this.samples[this.written++ % this.samples.length] = sample;
    this.needed -= block.length;
  }

  /** Never classify a padded first frame or vote for the same audio twice. */
  take(): Float32Array | null {
    if (this.needed > 0) return null;
    const n = this.samples.length;
    const start = this.written % n;
    const frame = new Float32Array(n);
    frame.set(this.samples.subarray(start));
    frame.set(this.samples.subarray(0, start), n - start);
    this.needed = Math.floor(n / 2);
    return frame;
  }

  clear() {
    this.samples.fill(0);
    this.written = 0;
    this.needed = this.samples.length;
  }
}

export function measureInput(samples: Float32Array) {
  let energy = 0;
  for (const sample of samples) energy += sample * sample;
  const rms = Math.sqrt(energy / Math.max(1, samples.length));
  const db = 20 * Math.log10(Math.max(1e-9, rms));
  return { rms, percent: Math.round(Math.min(100, Math.max(0, (db + 70) * 1.6))) };
}

export function microphoneHelp(error: unknown): string {
  switch ((error as Error)?.name) {
    case 'NotAllowedError':
    case 'SecurityError': return 'Allow microphone access in this site’s permissions, then tap Start listening.';
    case 'NotFoundError': return 'No microphone found. Connect one and try again.';
    case 'AbortError':
    case 'NotReadableError': return 'The microphone is busy. Close other recording apps and try again.';
    default: return 'Could not open this microphone. Check microphone access and try again.';
  }
}

/** One session owns one audio context, including during the permission prompt. */
export class LocalMicrophone {
  private ctx?: AudioContext;
  private stream?: MediaStream;
  private node?: AudioNode;
  private detach?: () => void;
  private ring?: SoundWindow;
  private timer?: number;
  private ended = false;

  async start(
    onReady: () => Promise<void>,
    onWindow: (samples: Float32Array, rate: number) => void,
    onFailure: (message: string) => void
  ) {
    const fail = (message: string) => {
      if (this.ended) return;
      this.stop();
      onFailure(message);
    };
    if (!navigator.mediaDevices?.getUserMedia || !window.isSecureContext) {
      fail('Open Guide over HTTPS in a browser with microphone access.');
      return;
    }
    try {
      // Unlock audio during the button press. A permission sheet can consume the gesture.
      const ctx = this.ctx = new AudioContext();
      const resumed = ctx.resume().then(() => true, () => false);
      this.timer = window.setTimeout(() => fail('Microphone permission timed out. Allow access and try again.'), 45_000);
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: true }
      });
      if (this.ended) { stream.getTracks().forEach(t => t.stop()); return; }
      this.stream = stream;
      for (const track of stream.getAudioTracks()) {
        track.onended = () => fail('The microphone disconnected. Reconnect it and start listening again.');
      }
      window.clearTimeout(this.timer);
      this.timer = window.setTimeout(() => fail('Audio could not start. Tap Start listening again.'), 6_000);
      const unlocked = await resumed;
      if (this.ended) return;
      if (!unlocked || ctx.state !== 'running') { fail('Tap Start listening to enable sound in this browser.'); return; }
      window.clearTimeout(this.timer);
      this.timer = window.setTimeout(() => fail('The sound model took too long to load. Check Offline use in Settings.'), 30_000);
      try { await onReady(); }
      catch { fail('The sound model could not load. Open Offline use in Settings to prepare it, then retry.'); return; }
      if (this.ended) return;
      const source = ctx.createMediaStreamSource(stream);
      const ring = this.ring = new SoundWindow(ctx.sampleRate);
      let lastInput = performance.now();
      const receive = (data: Float32Array) => {
        if (this.ended) return;
        lastInput = performance.now();
        ring.push(data);
        const samples = ring.take();
        if (!samples) return;
        try { onWindow(samples, ctx.sampleRate); }
        catch { fail('Sound recognition stopped. Check Offline use in Settings and try again.'); }
        finally { samples.fill(0); }
      };
      if (ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
        try {
          await ctx.audioWorklet.addModule(new URL('./capture.worklet.js', import.meta.url));
          if (this.ended) return;
          const node = new AudioWorkletNode(ctx, 'local-sound-input', { channelCount: 1, channelCountMode: 'explicit' });
          node.port.onmessage = e => receive(e.data);
          this.detach = () => { node.port.onmessage = null; node.port.close(); };
          this.node = node;
        } catch { /* Embedded browsers may require the older Web Audio callback. */ }
      }
      if (this.ended) return;
      if (!this.node) {
        const node = ctx.createScriptProcessor(4096, 1, 1);
        node.onaudioprocess = e => receive(e.inputBuffer.getChannelData(0));
        this.detach = () => { node.onaudioprocess = null; };
        this.node = node;
      }
      const mute = ctx.createGain();
      mute.gain.value = 0;
      source.connect(this.node).connect(mute).connect(ctx.destination);
      window.clearTimeout(this.timer);
      lastInput = performance.now();
      this.timer = window.setInterval(() => {
        if (performance.now() - lastInput > 5_000 || stream.getAudioTracks().some(t => t.muted || t.readyState === 'ended')) {
          fail('Microphone input stopped. Check microphone access and tap Start listening again.');
        }
      }, 1_000);
    } catch (error) { fail(microphoneHelp(error)); }
  }

  stop() {
    if (this.ended) return;
    this.ended = true;
    window.clearTimeout(this.timer);
    this.stream?.getTracks().forEach(t => { t.onended = null; t.stop(); });
    this.detach?.();
    this.node?.disconnect();
    this.ring?.clear();
    if (this.ctx && this.ctx.state !== 'closed') void this.ctx.close().catch(() => undefined);
  }
}
