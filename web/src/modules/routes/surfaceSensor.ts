import { asset } from '../../core/models';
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

export interface SurfaceReading { kind: SurfaceKind | null; probabilities: number[]; rms: number }

export class SurfaceSensor {
  private windows: MotionWindows;
  private history: number[][] = [];
  private pending: number[] | null = null;
  private handler = (e: DeviceMotionEvent) => this.onMotion(e);
  private gotEvents = false;
  private stopped = false;
  private endProbe: (() => void) | null = null;

  constructor(private onReading: (r: SurfaceReading) => void) {
    this.windows = new MotionWindows(() => { this.history = []; this.pending = null; }, (_t, s) => { void this.classify(baseFeatures(s)); });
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
    if (!a || !r || a.x === null || r.alpha === null) return;
    this.gotEvents = true;
    const k = Math.PI / 180; // browsers report deg/s; the model was trained on Android rad/s
    this.windows.add(e.timeStamp, { ax: a.x!, ay: a.y!, az: a.z!, gx: (r.beta ?? 0) * k, gy: (r.gamma ?? 0) * k, gz: (r.alpha ?? 0) * k });
  }

  private async classify(current: number[]) {
    const previous = this.pending;
    this.pending = current;
    if (!previous) return;
    const features = assembleFeatures(previous, this.history, current);
    this.history.push(previous);
    if (this.history.length > 20) this.history.shift();
    const { ort, s } = await model();
    if (this.stopped) return;
    const out = await s.run({ X: new ort.Tensor('float32', features, [1, 36]) });
    if (this.stopped) return;
    const probs = Array.from((out.probabilities ?? out[s.outputNames[0]]).data as Float32Array);
    this.onReading({ kind: surfaceSuggestion(probs, previous[0]), probabilities: probs, rms: previous[0] });
  }
}
