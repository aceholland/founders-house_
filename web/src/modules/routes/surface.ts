/*
 * Wheelchair surface sensing (section 9.4 M2). TypeScript port of the Android SurfaceFeatures
 * (itself a port of Curbcut, MIT, Copyright 2026 Ayaan Gupta). Two-second windows of 50 Hz
 * accelerometer + gyroscope data become 36 features for the released Curbcut ONNX model, which
 * returns probabilities for {smooth, rough, bump}.
 */

export interface Axes { ax: number; ay: number; az: number; gx: number; gy: number; gz: number }

export const COUNT = 100;
const EPS = 1e-9;
const cosines = Array.from({ length: COUNT }, (_, i) => Math.cos((2 * Math.PI * i) / COUNT));
const sines = Array.from({ length: COUNT }, (_, i) => Math.sin((2 * Math.PI * i) / COUNT));
const hann = cosines.map((c) => 0.5 - 0.5 * c);
const hannEnergy = hann.reduce((s, h) => s + h * h, 0);
const BANDS: [number, number][] = [[1, 5], [6, 15], [16, 29], [30, 50]];
const CONTEXT = [0, 2, 6, 18, 10, 11];

const sum = (a: number[]) => a.reduce((s, x) => s + x, 0);

export function baseFeatures(samples: Axes[]): number[] {
  if (samples.length !== COUNT) throw new Error('need 100 samples');
  const mx = sum(samples.map((s) => s.ax)) / COUNT;
  const my = sum(samples.map((s) => s.ay)) / COUNT;
  const mz = sum(samples.map((s) => s.az)) / COUNT;
  const g = Math.sqrt(mx * mx + my * my + mz * mz);
  const ux = mx / (g + EPS), uy = my / (g + EPS), uz = mz / (g + EPS);
  let horizontal = 0;
  const v = samples.map((s) => {
    const along = s.ax * ux + s.ay * uy + s.az * uz;
    horizontal += (s.ax - along * ux) ** 2 + (s.ay - along * uy) ** 2 + (s.az - along * uz) ** 2;
    return along - g;
  });
  const squares = v.map((x) => x * x);
  const energy = sum(squares);
  const rms = Math.sqrt(energy / COUNT);
  const peak = Math.max(...v.map(Math.abs));
  const jerk = v.slice(1).map((x, i) => (x - v[i]) * 50);
  const power = new Array(51).fill(0);
  for (let k = 1; k <= 50; k++) {
    let re = 0, im = 0;
    for (let i = 0; i < COUNT; i++) { const idx = (k * i) % COUNT; re += v[i] * hann[i] * cosines[idx]; im -= v[i] * hann[i] * sines[idx]; }
    power[k] = (re * re + im * im) / hannEnergy;
  }
  const band = BANDS.map(([a, b]) => { let s = 0; for (let k = a; k <= b; k++) s += power[k]; return s; });
  const gx = sum(samples.map((s) => s.gx)) / COUNT, gy = sum(samples.map((s) => s.gy)) / COUNT, gz = sum(samples.map((s) => s.gz)) / COUNT;
  const rotation = samples.map((s) => (s.gx - gx) ** 2 + (s.gy - gy) ** 2 + (s.gz - gz) ** 2);
  const blocks: number[] = [];
  for (let i = 0; i < COUNT; i += 10) blocks.push(Math.sqrt(sum(squares.slice(i, i + 10)) / 10));
  blocks.sort((a, b) => a - b);
  let regularity = -Infinity;
  for (let lag = 15; lag <= 40; lag++) {
    let cross = 0, a = 0, b = 0;
    for (let i = 0; i < COUNT - lag; i++) { cross += v[i] * v[i + lag]; a += squares[i]; b += squares[i + lag]; }
    regularity = Math.max(regularity, cross / (Math.sqrt(a * b) + EPS));
  }
  let peakBin = 1;
  for (let k = 2; k <= 50; k++) if (power[k] > power[peakBin]) peakBin = k;
  let centroid = 0;
  for (let k = 1; k <= 50; k++) centroid += k * 0.5 * power[k];
  let zc = 0;
  for (let i = 1; i < COUNT; i++) if ((v[i] >= 0) !== (v[i - 1] >= 0)) zc++;
  const sortedSq = [...squares].sort((a, b) => b - a);
  return [
    rms, Math.max(...v) - Math.min(...v), peak, peak / (rms + EPS),
    sum(squares.map((x) => x * x)) / COUNT / ((energy / COUNT) ** 2 + EPS), Math.sqrt(horizontal / COUNT),
    Math.sqrt(sum(jerk.map((x) => x * x)) / jerk.length), Math.max(...jerk.map(Math.abs)),
    ...band.map((b) => Math.log10(b + 1e-6)), (band[2] + band[3]) / (sum(band) + EPS),
    peakBin * 0.5, centroid / (sum(power) + EPS),
    Math.sqrt(sum(rotation) / COUNT), Math.sqrt(Math.max(...rotation)), zc / COUNT,
    blocks[blocks.length - 1] / (blocks[4] + 0.05), sum(sortedSq.slice(0, 5)) / (energy + EPS),
    regularity
  ];
}

export function assembleFeatures(base: number[], history: number[][], next: number[] | null): Float32Array {
  const hf = (row: number[]) => Math.log10(10 ** row[10] + 10 ** row[11]);
  const recent = history.slice(-20);
  const median = (f: (r: number[]) => number) => {
    const o = recent.map(f).sort((a, b) => a - b);
    return (o[Math.floor((o.length - 1) / 2)] + o[Math.floor(o.length / 2)]) / 2;
  };
  const relative = recent.length < 3 ? [1, 1, 0] : [
    base[0] / (median((r) => r[0]) + 1e-6), base[6] / (median((r) => r[6]) + 1e-6), hf(base) - median(hf)
  ];
  const previous = recent[recent.length - 1] ?? base;
  const following = next ?? base;
  return Float32Array.from([...base, ...relative, ...CONTEXT.map((i) => previous[i]), ...CONTEXT.map((i) => following[i])]);
}

/** Resamples irregular sensor events to a 50 Hz grid and emits 100-sample windows. */
export class MotionWindows {
  private prev: Axes | null = null;
  private prevT = 0;
  private nextT = 0;
  private samples: Axes[] = [];
  constructor(private onGap: () => void, private onWindow: (midT: number, s: Axes[]) => void) {}

  add(t: number, a: Axes) {
    if (this.prev && t <= this.prevT) return;
    const finite = Object.values(a).every(Number.isFinite);
    if (!finite || (this.prev && t - this.prevT > 100)) { this.prev = null; this.samples = []; this.onGap(); }
    if (!finite) return;
    const p = this.prev;
    if (!p) this.nextT = t;
    else while (this.nextT <= t) {
      const f = (this.nextT - this.prevT) / (t - this.prevT);
      this.samples.push({ ax: p.ax + f * (a.ax - p.ax), ay: p.ay + f * (a.ay - p.ay), az: p.az + f * (a.az - p.az), gx: p.gx + f * (a.gx - p.gx), gy: p.gy + f * (a.gy - p.gy), gz: p.gz + f * (a.gz - p.gz) });
      if (this.samples.length === COUNT) { this.onWindow(this.nextT - 990, this.samples); this.samples = []; }
      this.nextT += 20;
    }
    this.prev = a;
    this.prevT = t;
  }
}

export type SurfaceKind = 'smooth' | 'rough' | 'bump';

/** Same acceptance rule as the Android app: confident, clearly separated, real vibration present. */
export function surfaceSuggestion(prob: Float32Array | number[], verticalRms: number): SurfaceKind | null {
  if (prob.length !== 3 || !Number.isFinite(verticalRms) || verticalRms < 0.1 ||
      Array.from(prob).some(p => !Number.isFinite(p) || p < 0 || p > 1)) return null;
  const order = [0, 1, 2].sort((a, b) => prob[b] - prob[a]);
  const top = order[0];
  if (top === 0 || prob[top] < 0.7 || prob[top] - prob[order[1]] < 0.18) return null;
  return top === 1 ? 'rough' : 'bump';
}
