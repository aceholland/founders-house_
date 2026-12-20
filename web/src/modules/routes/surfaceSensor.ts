import { asset } from '../../core/models';
import { guidanceFix } from '../../core/heading';
import type { Fix } from '../../core/sensors';
import { assembleFeatures, baseFeatures, MotionWindows, surfaceSuggestion, SurfaceKind } from './surface';

/* Runs the Curbcut ONNX surface model on live phone motion (DeviceMotion events). */

let session: Promise<any> | null = null;
async function model() {
  if (!session) {
    session = (async () => {
      // CPU (WebAssembly) build only: the model is tiny and this keeps the download small.
      const ort = await import('onnxruntime-web/wasm');
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.wasmPaths = asset('ort/');
      const s = await ort.InferenceSession.create(asset('models/curbcut_roughness.onnx'), { executionProviders: ['wasm'] });
      return { ort, s };
    })();
    session.catch(() => { session = null; });
  }
  return session;
}

export interface SurfaceReading { kind: SurfaceKind | null; probabilities: number[]; rms: number; observedAt: number }

/** The model uses a following two-second window. Tag the original observation,
 * not the location the chair has reached by the time inference completes. */
export function surfaceLocation(fixes: Fix[], observedAt: number, now = Date.now()): Fix | null {
  if (!Number.isFinite(observedAt) || observedAt > now || now - observedAt > 6000) return null;
  const error = (fix: Fix) => Math.abs(observedAt - fix.at);
  return fixes.filter(f => guidanceFix(f, now) && error(f) <= 1500)
    .sort((a,b) => error(a) - error(b) || a.accuracy - b.accuracy)[0] ?? null;
}

export class SurfaceSensor {
  private windows: MotionWindows;
  private history: number[][] = [];
  private pending: { values: number[]; observedAt: number } | null = null;
  private sequence = 0;
  private handler = (e: DeviceMotionEvent) => this.onMotion(e);
  private gotEvents = false;
  private stopped = false;
  private endProbe: (() => void) | null = null;

  constructor(private onReading: (r: SurfaceReading) => void, private onError: () => void) {
    this.windows = new MotionWindows(() => { this.sequence++; this.history = []; this.pending = null; }, (t, s) => {
      const at = t > 1e12 ? t : performance.timeOrigin + t;
      void this.classify(baseFeatures(s), at).catch(() => {
        if (!this.stopped) { this.stop(); this.onError(); }
      });
    });
  }

  async start(): Promise<string | null> {
    if (typeof DeviceMotionEvent === 'undefined') return 'This device has no motion sensors available to the browser.';
    try { await model(); } catch (e: any) { return `The surface model could not load: ${e?.message ?? e}`; }
    if (this.stopped) return 'Motion sensing stopped.';
    window.addEventListener('devicemotion', this.handler);
    await new Promise<void>(resolve => {
      const timer = setTimeout(resolve, 1500);
      this.endProbe = () => { clearTimeout(timer); resolve(); };
    });
    this.endProbe = null;
    if (this.stopped) return 'Motion sensing stopped.';
    if (!this.gotEvents) { this.stop(); return 'No motion readings arrived. On iPhone allow Motion access; on a laptop this needs a phone.'; }
    return null;
  }

  stop() {
    this.stopped = true;
    this.endProbe?.();
    window.removeEventListener('devicemotion', this.handler);
  }

  private onMotion(e: DeviceMotionEvent) {
    const a = e.accelerationIncludingGravity;
    const r = e.rotationRate;
    if (!a || !r || ![a.x,a.y,a.z,r.alpha,r.beta,r.gamma].every(Number.isFinite)) return;
    this.gotEvents = true;
    const k = Math.PI / 180; // browsers report deg/s; the model was trained on Android rad/s
    this.windows.add(e.timeStamp, { ax: a.x!, ay: a.y!, az: a.z!, gx: (r.beta ?? 0) * k, gy: (r.gamma ?? 0) * k, gz: (r.alpha ?? 0) * k });
  }

  private async classify(current: number[], observedAt: number) {
    const previous = this.pending;
    this.pending = { values: current, observedAt };
    if (!previous) return;
    const seq = ++this.sequence;
    const features = assembleFeatures(previous.values, this.history, current);
    this.history.push(previous.values);
    if (this.history.length > 20) this.history.shift();
    const { ort, s } = await model();
    if (this.stopped || this.sequence !== seq) return;
    const out = await s.run({ X: new ort.Tensor('float32', features, [1, 36]) });
    try {
      if (this.stopped || this.sequence !== seq) return;
      const probs = Array.from((out.probabilities ?? out[s.outputNames[0]]).data as Float32Array);
      if (probs.length !== 3 || !probs.every(Number.isFinite)) throw new Error('Invalid surface reading');
      this.onReading({ kind: surfaceSuggestion(probs, previous.values[0]), probabilities: probs,
        rms: previous.values[0], observedAt: previous.observedAt });
    } finally {
      for (const key of Object.keys(out)) out[key].dispose?.();
    }
  }
}
