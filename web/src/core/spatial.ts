import { ownResource, type ResourceOwner } from './resources';
/*
 * Spatial audio cues (section 9.2 V1, math 5). A tone is placed at azimuth theta using the
 * Woodworth interaural time difference ITD = (a/c)(theta + sin theta) plus a level difference.
 */

const HEAD_RADIUS = 0.0875; // metres
const SPEED_OF_SOUND = 343; // m/s

let ctx: AudioContext | null = null;
const playing = new Set<OscillatorNode>();
export function stopTones() {
  for (const osc of playing) {
    try { osc.stop(); osc.disconnect(); } catch { /* Already stopped. */ }
  }
  playing.clear();
}
export function audio(): AudioContext {
  if (!ctx) ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

export function woodworthItd(thetaRad: number): number {
  const t = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, thetaRad));
  return (HEAD_RADIUS / SPEED_OF_SOUND) * (Math.abs(t) + Math.sin(Math.abs(t)));
}

/** pan in -1 (left) .. 1 (right). */
export function tone(pan: number, opts: { freq?: number; ms?: number; volume?: number; type?: OscillatorType } = {}) {
  try {
    const ac = audio();
    const now = ac.currentTime;
    const ms = opts.ms ?? 120;
    const osc = ac.createOscillator();
    osc.type = opts.type ?? 'sine';
    osc.frequency.value = opts.freq ?? 880;
    const env = ac.createGain();
    const vol = opts.volume ?? 0.25;
    env.gain.setValueAtTime(0.0001, now);
    env.gain.exponentialRampToValueAtTime(vol, now + 0.01);
    env.gain.exponentialRampToValueAtTime(0.0001, now + ms / 1000);
    const theta = pan * (Math.PI / 2);
    const itd = woodworthItd(theta);
    const left = ac.createDelay(0.01);
    const right = ac.createDelay(0.01);
    const lg = ac.createGain();
    const rg = ac.createGain();
    // The far ear hears the tone later and quieter.
    left.delayTime.value = pan > 0 ? itd : 0;
    right.delayTime.value = pan < 0 ? itd : 0;
    lg.gain.value = Math.min(1, 1 - pan * 0.6);
    rg.gain.value = Math.min(1, 1 + pan * 0.6);
    const merger = ac.createChannelMerger(2);
    osc.connect(env);
    env.connect(left).connect(lg).connect(merger, 0, 0);
    env.connect(right).connect(rg).connect(merger, 0, 1);
    merger.connect(ac.destination);
    playing.add(osc);
    osc.onended = () => { playing.delete(osc); merger.disconnect(); };
    osc.start(now);
    osc.stop(now + ms / 1000 + 0.02);
  } catch { /* audio unavailable */ }
}

/**
 * A repeating beacon: the beep comes from the hazard's direction and repeats faster as the
 * distance falls (Project Guideline's idea of sound that grows as you drift).
 */
export class Beacon {
  private owner?: ResourceOwner;
  private timer: number | null = null;
  private pan = 0;
  private distance: number | null = null;
  private freq = 660;

  set(pan: number | null, distance: number | null, urgent = false) {
    if (pan === null || distance === null) { this.stop(); return; }
    this.pan = pan;
    this.distance = distance;
    this.freq = urgent ? 1046 : 660;
    if (!this.owner?.active) {
      this.owner = ownResource('beacon');
      this.owner.cleanup(() => {
        if (this.timer !== null) clearTimeout(this.timer);
        this.timer = null;
        this.distance = null;
      });
    }
    if (this.timer === null && this.owner.active) this.loop();
  }

  private loop = () => {
    if (this.distance === null) { this.timer = null; return; }
    tone(this.pan, { freq: this.freq, ms: 90, volume: 0.2 });
    const interval = Math.max(140, Math.min(1100, this.distance * 280));
    this.timer = window.setTimeout(this.loop, interval);
  };

  stop() { this.owner?.release(); }
}
