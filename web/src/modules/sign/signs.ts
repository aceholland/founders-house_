/*
 * Isolated ISL sign recognition (section 9.3 H1), ported from the Android SignTemplates /
 * ReferenceSignTemplates code, which adapts ISLKit features.py (MIT, Copyright (c) 2026 Jayraj).
 *
 * MediaPipe hand + pose landmarks -> normalise (shoulder midpoint origin, shoulder width scale,
 * wrist-centred hand shapes) -> resample to 32 frames -> banded dynamic time warping against
 * the bundled INCLUDE reference templates and the user's own taught phrases, with a reject rule
 * ("not sure, please repeat") when the winner is not clearly better than the runner-up.
 */

export const FRAME_COUNT = 32;
export const HAND_JOINTS = 21;
export const POSE_POINTS = [0, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24];
export const MIN_EXAMPLES = 2;
export const MAX_EXAMPLES = 3;

export interface P { x: number; y: number; z: number }
export interface Hand { wrist: P; palmScale: number; shape: P[] }
export interface Frame { left: Hand | null; right: Hand | null; pose: (P | null)[] }
export interface Clip { frames: Frame[]; durationMs: number }
export interface TimedFrame { t: number; frame: Frame | null }

const add = (a: P, b: P): P => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const sub = (a: P, b: P): P => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const mul = (a: P, f: number): P => ({ x: a.x * f, y: a.y * f, z: a.z * f });
const sq = (a: P, b: P) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2;
const img = (a: P, b: P) => Math.hypot(a.x - b.x, a.y - b.y);
const okP = (p: P, lim = 6) => Math.abs(p.x) <= lim && Math.abs(p.y) <= lim && Math.abs(p.z) <= lim && Number.isFinite(p.x + p.y + p.z);

function handValid(h: Hand) {
  return okP(h.wrist) && h.palmScale >= 0.02 && h.palmScale <= 1.5 && h.shape.length === HAND_JOINTS && h.shape.every((p) => okP(p));
}
function posePoint(f: Frame, idx: number) { return f.pose[POSE_POINTS.indexOf(idx)] ?? null; }
export function frameValid(f: Frame) {
  return (f.left !== null || f.right !== null) && (f.left === null || handValid(f.left)) && (f.right === null || handValid(f.right)) &&
    f.pose.length === POSE_POINTS.length && f.pose.every((p) => p === null || okP(p)) && posePoint(f, 11) !== null && posePoint(f, 12) !== null;
}
export function clipValid(c: Clip) {
  return c.frames.length === FRAME_COUNT && c.durationMs >= 600 && c.durationMs <= 5000 && c.frames.every(frameValid);
}

export interface ObservedPoint { p: P; visibility: number }

/**
 * pose: 33 MediaPipe pose landmarks; hands: up to two lists of 21 landmarks. Coordinates must be
 * aspect corrected: x, y * (height / width), z as returned by the model.
 */
export function normalizeFrame(pose: ObservedPoint[], hands: P[][]): Frame | null {
  if (pose.length < 25) return null;
  const vis = (i: number, min = 0.4) => (pose[i].visibility >= min && okP(pose[i].p) ? pose[i].p : null);
  const ls = vis(11, 0.55);
  const rs = vis(12, 0.55);
  if (!ls || !rs) return null;
  const origin = mul(add(ls, rs), 0.5);
  const bodyScale = Math.sqrt(sq(ls, rs));
  if (bodyScale < 0.08 || bodyScale > 1.5) return null;
  const available = hands.filter((h) => h.length === HAND_JOINTS && h.every((p) => okP(p))).slice(0, 2);
  if (!available.length) return null;
  const lw = pose[15].p, rw = pose[16].p;
  if (!okP(lw) || !okP(rw) || Math.max(pose[15].visibility, pose[16].visibility) < 0.25) return null;
  const [first, second] = available;
  const firstIsLeft = second === undefined
    ? img(first[0], lw) <= img(first[0], rw)
    : img(first[0], lw) + img(second[0], rw) <= img(first[0], rw) + img(second[0], lw);
  const leftRaw = firstIsLeft ? first : second ?? null;
  const rightRaw = firstIsLeft ? second ?? null : first;
  const hand = (raw: P[] | null, bodyWrist: P): Hand | null => {
    if (!raw || img(raw[0], bodyWrist) > bodyScale * 0.65) return null;
    const scale = Math.sqrt(sq(raw[9], raw[0]));
    if (scale < 0.012) return null;
    const wrist = { x: raw[0].x, y: raw[0].y, z: bodyWrist.z };
    const h: Hand = { wrist: mul(sub(wrist, origin), 1 / bodyScale), palmScale: scale / bodyScale, shape: raw.map((p) => mul(sub(p, raw[0]), 1 / scale)) };
    return handValid(h) ? h : null;
  };
  const left = hand(leftRaw, lw);
  const right = hand(rightRaw, rw);
  if (!left && !right) return null;
  const body = POSE_POINTS.map((i) => { const v = vis(i); if (!v) return null; const n = mul(sub(v, origin), 1 / bodyScale); return okP(n) ? n : null; });
  const f: Frame = { left, right, pose: body };
  return frameValid(f) ? f : null;
}

function lerpP(a: P, b: P, t: number) { return add(a, mul(sub(b, a), t)); }
function interp(a: Frame, b: Frame, t: number): Frame {
  const hand = (x: Hand | null, y: Hand | null): Hand | null => {
    if (!x || !y) return t < 0.5 ? x : y;
    return { wrist: lerpP(x.wrist, y.wrist, t), palmScale: x.palmScale + (y.palmScale - x.palmScale) * t, shape: x.shape.map((p, i) => lerpP(p, y.shape[i], t)) };
  };
  return {
    left: hand(a.left, b.left), right: hand(a.right, b.right),
    pose: a.pose.map((p, i) => { const q = b.pose[i]; return p && q ? lerpP(p, q, t) : t < 0.5 ? p : q; })
  };
}

/** Rejects incomplete captures and resamples real timestamps into 32 frames. */
export function makeClip(capture: TimedFrame[]): Clip | null {
  const usable = capture.filter((c) => c.frame !== null && frameValid(c.frame)) as { t: number; frame: Frame }[];
  if (usable.length < 7 || usable.length * 100 < capture.length * 55) return null;
  const duration = usable[usable.length - 1].t - usable[0].t;
  if (duration < 600 || duration > 5000) return null;
  for (let i = 1; i < usable.length; i++) if (usable[i].t <= usable[i - 1].t || usable[i].t - usable[i - 1].t > 750) return null;
  let r = 1;
  const frames: Frame[] = [];
  for (let k = 0; k < FRAME_COUNT; k++) {
    const target = usable[0].t + (duration * k) / (FRAME_COUNT - 1);
    while (r < usable.length - 1 && usable[r].t < target) r++;
    const a = usable[r - 1], b = usable[r];
    const t = Math.min(1, Math.max(0, (target - a.t) / (b.t - a.t)));
    frames.push(interp(a.frame, b.frame, t));
  }
  const clip = { frames, durationMs: Math.round(duration) };
  return clipValid(clip) ? clip : null;
}

/* ------------- Distances ------------- */

function personalFrameDistance(a: Frame, b: Frame): number {
  const hd = (x: Hand | null, y: Hand | null): number | null => {
    if (!x && !y) return null;
    if (!x || !y) return 1;
    let s = 0;
    for (let i = 0; i < HAND_JOINTS; i++) s += sq(x.shape[i], y.shape[i]);
    return 0.6 * Math.sqrt(s / HAND_JOINTS) + 0.4 * Math.sqrt(sq(x.wrist, y.wrist));
  };
  const l = hd(a.left, b.left), r = hd(a.right, b.right);
  const hand = l !== null && r !== null ? (l + r) / 2 : l ?? r ?? 1;
  let bs = 0, n = 0;
  a.pose.forEach((p, i) => { const q = b.pose[i]; if (p && q) { bs += sq(p, q); n++; } });
  return 0.85 * hand + 0.15 * Math.sqrt(bs / Math.max(1, n));
}

export function personalClipDistance(a: Clip, b: Clip): number {
  if (!clipValid(a) || !clipValid(b)) return Infinity;
  const N = FRAME_COUNT;
  let prev = new Float64Array(N + 1).fill(Infinity);
  let cur = new Float64Array(N + 1);
  prev[0] = 0;
  for (let i = 1; i <= N; i++) {
    cur.fill(Infinity);
    for (let j = Math.max(1, i - 6); j <= Math.min(N, i + 6); j++) {
      cur[j] = personalFrameDistance(a.frames[i - 1], b.frames[j - 1]) + Math.min(prev[j], cur[j - 1], prev[j - 1]);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[N] / N;
}

function refFrameDistance(a: Frame, b: Frame): number {
  const d2 = (p: P, q: P) => (p.x - q.x) ** 2 + (p.y - q.y) ** 2 + 0.25 * (p.z - q.z) ** 2;
  let cost = 0, count = 0, shared = 0;
  const cmp = (x: Hand | null, y: Hand | null) => {
    if (!x && !y) return;
    count++;
    if (!x || !y) { cost += 0.4; return; }
    shared++;
    let s = 0;
    for (let i = 0; i < HAND_JOINTS; i++) s += d2(x.shape[i], y.shape[i]);
    cost += 0.65 * Math.sqrt(s / HAND_JOINTS) + 0.35 * Math.sqrt(d2(x.wrist, y.wrist));
  };
  cmp(a.left, b.left);
  cmp(a.right, b.right);
  const hand = shared === 0 ? 0.85 : cost / count;
  let bs = 0, n = 0;
  a.pose.forEach((p, i) => { const q = b.pose[i]; if (p && q) { bs += d2(p, q); n++; } });
  return 0.88 * hand + 0.12 * Math.sqrt(bs / Math.max(1, n));
}

export function referenceClipDistance(a: Clip, b: Clip): number {
  if (!clipValid(a) || !clipValid(b)) return Infinity;
  const N = FRAME_COUNT;
  let prev = new Float64Array(N + 1).fill(Infinity);
  let cur = new Float64Array(N + 1);
  let prevSteps = new Int32Array(N + 1);
  let curSteps = new Int32Array(N + 1);
  prev[0] = 0;
  for (let i = 1; i <= N; i++) {
    cur.fill(Infinity);
    curSteps.fill(0);
    for (let j = Math.max(1, i - 9); j <= Math.min(N, i + 9); j++) {
      let cost = prev[j - 1], steps = prevSteps[j - 1];
      const up = prev[j] + 0.015;
      if (up < cost) { cost = up; steps = prevSteps[j]; }
      const left = cur[j - 1] + 0.015;
      if (left < cost) { cost = left; steps = curSteps[j - 1]; }
      cur[j] = cost + refFrameDistance(a.frames[i - 1], b.frames[j - 1]);
      curSteps[j] = steps + 1;
    }
    [prev, cur] = [cur, prev];
    [prevSteps, curSteps] = [curSteps, prevSteps];
  }
  const ld = Math.abs(a.frames.filter((f) => f.left).length - b.frames.filter((f) => f.left).length);
  const rd = Math.abs(a.frames.filter((f) => f.right).length - b.frames.filter((f) => f.right).length);
  return prev[N] / Math.max(1, prevSteps[N]) + 0.15 * ((ld + rd) / (2 * N));
}

/* ------------- Vocabulary ------------- */

export interface LearnedSign { id: string; label: string; examples: Clip[] }
export interface ReferenceSign { label: string; examples: Clip[] }
export interface SignMatch { label: string; source: 'personal' | 'include'; distance: number; confidence: number }

export function labelKey(label: string) {
  return label.normalize('NFKC').trim().replace(/[.!?।]+$/, '').replace(/\s+/g, ' ').toLowerCase();
}

export function compatibleExample(previous: Clip[], current: Clip) {
  return previous.every((c) => personalClipDistance(c, current) <= 0.26);
}

export function rankPersonal(clip: Clip, signs: LearnedSign[]) {
  return signs.filter((s) => s.examples.length >= MIN_EXAMPLES && s.examples.length <= MAX_EXAMPLES).map((sign) => {
    const d = sign.examples.map((e) => personalClipDistance(clip, e)).sort((a, b) => a - b);
    return { sign, best: d[0], support: d[1], distance: (d[0] + d[1]) / 2 };
  }).sort((a, b) => a.distance - b.distance);
}

export function acceptPersonal(ranked: ReturnType<typeof rankPersonal>) {
  const w = ranked[0];
  if (!w || w.best > 0.2 || w.support > 0.28 || w.distance > 0.23) return null;
  const runner = ranked[1];
  if (runner && runner.distance - w.distance < 0.075) return null;
  return w;
}

/** Personal phrases win first; then the INCLUDE references with a margin-based reject rule. */
export function matchVocabulary(clip: Clip, personal: LearnedSign[], references: ReferenceSign[]): SignMatch | null {
  if (!clipValid(clip)) return null;
  const p = acceptPersonal(rankPersonal(clip, personal));
  if (p) return { label: p.sign.label, source: 'personal', distance: p.distance, confidence: Math.max(0, 1 - p.distance / 0.23) };
  const ranked = references.filter((r) => r.examples.length > 0 && r.examples.length <= MAX_EXAMPLES)
    .map((r) => ({ r, d: Math.min(...r.examples.map((e) => referenceClipDistance(clip, e))) }))
    .sort((a, b) => a.d - b.d);
  const w = ranked[0];
  if (!w || w.d > 0.32) return null;
  const key = labelKey(w.r.label);
  const otherRef = ranked.find((x) => labelKey(x.r.label) !== key)?.d;
  const otherPersonal = personal.filter((s) => labelKey(s.label) !== key).flatMap((s) => s.examples)
    .reduce<number | undefined>((m, e) => { const d = referenceClipDistance(clip, e); return m === undefined || d < m ? d : m; }, undefined);
  const competitor = [otherRef, otherPersonal].filter((x): x is number => x !== undefined).reduce<number | undefined>((m, x) => (m === undefined || x < m ? x : m), undefined);
  if (competitor === undefined) { if (w.d > 0.22) return null; }
  else if (competitor - w.d < 0.09 || w.d > competitor * 0.72) return null;
  const margin = competitor === undefined ? 0.1 : competitor - w.d;
  return { label: w.r.label, source: 'include', distance: w.d, confidence: Math.min(1, 0.5 + margin * 2) };
}

/** Best candidates regardless of the reject rule, shown to the user for transparency. */
export function topCandidates(clip: Clip, personal: LearnedSign[], references: ReferenceSign[], n = 3) {
  const all = [
    ...personal.map((s) => ({ label: s.label, d: Math.min(...s.examples.map((e) => referenceClipDistance(clip, e))) })),
    ...references.map((r) => ({ label: r.label, d: Math.min(...r.examples.map((e) => referenceClipDistance(clip, e))) }))
  ].sort((a, b) => a.d - b.d);
  const seen = new Set<string>();
  return all.filter((x) => { const k = labelKey(x.label); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, n);
}

/* ------------- Binary template format (GSR1, big-endian like Java DataInputStream) ------------- */

class Reader {
  private o = 0;
  constructor(private v: DataView) {}
  int() { const x = this.v.getInt32(this.o, false); this.o += 4; return x; }
  float() { const x = this.v.getFloat32(this.o, false); this.o += 4; return x; }
  bool() { const x = this.v.getUint8(this.o); this.o += 1; return x !== 0; }
  bytes(n: number) { const b = new Uint8Array(this.v.buffer, this.v.byteOffset + this.o, n); this.o += n; return b; }
  get remaining() { return this.v.byteLength - this.o; }
}

function decodeClips(r: Reader, minimum: number): Clip[] {
  const point = (): P => ({ x: r.float(), y: r.float(), z: r.float() });
  const hand = (): Hand | null => {
    if (!r.bool()) return null;
    const wrist = point();
    const palmScale = r.float();
    return { wrist, palmScale, shape: Array.from({ length: HAND_JOINTS }, point) };
  };
  if (r.int() !== 1) throw new Error('bad template version');
  const count = r.int();
  if (count < minimum || count > MAX_EXAMPLES) throw new Error('bad template count');
  const clips: Clip[] = [];
  for (let c = 0; c < count; c++) {
    const durationMs = r.int();
    const frames: Frame[] = [];
    for (let f = 0; f < FRAME_COUNT; f++) {
      const left = hand();
      const right = hand();
      const pose = POSE_POINTS.map(() => (r.bool() ? point() : null));
      frames.push({ left, right, pose });
    }
    const clip = { frames, durationMs };
    if (!clipValid(clip)) throw new Error('invalid template clip');
    clips.push(clip);
  }
  return clips;
}

export function decodeReferenceTemplates(buffer: ArrayBuffer): ReferenceSign[] {
  const r = new Reader(new DataView(buffer));
  if (r.int() !== 0x47535231) throw new Error('not a GSR1 file');
  const count = r.int();
  if (count < 1 || count > 100) throw new Error('bad template count');
  const out: ReferenceSign[] = [];
  for (let i = 0; i < count; i++) {
    const labelLength = r.int();
    const label = new TextDecoder().decode(r.bytes(labelLength));
    const payloadLength = r.int();
    const payload = r.bytes(payloadLength);
    const sub = new Reader(new DataView(payload.buffer, payload.byteOffset, payload.byteLength));
    out.push({ label, examples: decodeClips(sub, 1) });
    if (sub.remaining !== 0) throw new Error('trailing template bytes');
  }
  return out;
}
