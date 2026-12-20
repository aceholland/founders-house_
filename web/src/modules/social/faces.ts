import { useSyncExternalStore } from 'react';
import { asset, faceLandmarker, videoTs } from '../../core/models';

/*
 * Face memory (sections 2.2 and 2.5: Envision "identifies saved faces"; consent before
 * recognising known people). Ported from the Android KnownFaceDetector / KnownFaceAlignment /
 * KnownPersonMatcher:
 *  - five points (eyes, nose tip, mouth corners) from MediaPipe Face Landmarker,
 *  - least-squares similarity transform onto Intel's published 128 x 128 alignment target,
 *  - Intel Open Model Zoo face-reidentification-retail-0095 (256-d embedding) run with LiteRT.js,
 *  - conservative matching: similarity >= 0.60 and >= 0.12 ahead of the next person.
 * Session templates stay in process memory. Only the opt-in Android vault
 * can retain a protected template after leaving this screen.
 */

export const SIDE = 128;
export const DIMENSIONS = 256;
const REFERENCE = [
  [0.31556875, 0.4615741], [0.6826229, 0.4615741], [0.5002625, 0.6405054], [0.3494719, 0.824692], [0.6534365, 0.824692]
].map(([x, y]) => ({ x: x * SIDE, y: y * SIDE }));
const MIN_ENROLL = 0.55;
const MIN_MATCH = 0.6;
const MIN_SEPARATION = 0.12;
export const MAX_PEOPLE = 20;

export interface Pt { x: number; y: number }
export interface Alignment { a: number; b: number; tx: number; ty: number }

/** Similarity transform source -> 128 px target, or null when the face is not frontal enough. */
export function estimateAlignment(points: Pt[], width: number, height: number): Alignment | null {
  if (points.length !== 5 || points.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y) || p.x < 0 || p.y < 0 || p.x > width || p.y > height)) return null;
  const eyeX = points[1].x - points[0].x, eyeY = points[1].y - points[0].y;
  const eyeSq = eyeX * eyeX + eyeY * eyeY;
  if (eyeSq < 42 * 42 || Math.abs(Math.atan2(eyeY, eyeX)) > 0.4) return null;
  const mid = { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 };
  const nx = points[2].x - mid.x, ny = points[2].y - mid.y;
  const noseSide = (nx * eyeX + ny * eyeY) / eyeSq;
  const noseBelow = (eyeX * ny - eyeY * nx) / eyeSq;
  if (Math.abs(noseSide) > 0.22 || noseBelow < 0.2 || noseBelow > 0.86) return null;
  const sx0 = points.reduce((s, p) => s + p.x, 0) / 5, sy0 = points.reduce((s, p) => s + p.y, 0) / 5;
  const tx0 = REFERENCE.reduce((s, p) => s + p.x, 0) / 5, ty0 = REFERENCE.reduce((s, p) => s + p.y, 0) / 5;
  let den = 0, na = 0, nb = 0;
  points.forEach((p, i) => {
    const sx = p.x - sx0, sy = p.y - sy0, dx = REFERENCE[i].x - tx0, dy = REFERENCE[i].y - ty0;
    den += sx * sx + sy * sy; na += sx * dx + sy * dy; nb += sx * dy - sy * dx;
  });
  if (den <= 0) return null;
  const a = na / den, b = nb / den;
  if (!Number.isFinite(a) || !Number.isFinite(b) || a * a + b * b < 1e-6) return null;
  const al = { a, b, tx: tx0 - a * sx0 + b * sy0, ty: ty0 - b * sx0 - a * sy0 };
  const mse = points.reduce((s, p, i) => {
    const m = mapPoint(al, p);
    return s + (m.x - REFERENCE[i].x) ** 2 + (m.y - REFERENCE[i].y) ** 2;
  }, 0) / 5;
  if (Math.sqrt(mse) > 8) return null;
  const last = SIDE - 1;
  for (const c of [{ x: 0, y: 0 }, { x: last, y: 0 }, { x: 0, y: last }, { x: last, y: last }]) {
    const q = inversePoint(al, c);
    if (q.x < 0 || q.y < 0 || q.x > width - 1 || q.y > height - 1) return null;
  }
  return al;
}

export function mapPoint(al: Alignment, p: Pt): Pt { return { x: al.a * p.x - al.b * p.y + al.tx, y: al.b * p.x + al.a * p.y + al.ty }; }
export function inversePoint(al: Alignment, p: Pt): Pt {
  const det = al.a * al.a + al.b * al.b;
  const x = p.x - al.tx, y = p.y - al.ty;
  return { x: (al.a * x + al.b * y) / det, y: (-al.b * x + al.a * y) / det };
}

export function unit(v: ArrayLike<number>): number[] | null {
  if (v.length !== DIMENSIONS) return null;
  let n = 0;
  for (let i = 0; i < v.length; i++) { if (!Number.isFinite(v[i])) return null; n += v[i] * v[i]; }
  n = Math.sqrt(n);
  if (!(n > 1e-9)) return null;
  return Array.from(v, (x) => x / n);
}
const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0);

/** Three consistent samples become one template (Android KnownPersonMatcher.enroll). */
export function enrollTemplate(samples: number[][]): number[] | null {
  if (samples.length !== 3) return null;
  const v = samples.map(unit);
  if (v.some((x) => !x)) return null;
  for (let i = 0; i < 3; i++) for (let j = 0; j < i; j++) if (dot(v[i]!, v[j]!) < MIN_ENROLL) return null;
  return unit(v[0]!.map((_, k) => v[0]![k] + v[1]![k] + v[2]![k]));
}

export interface Person { id: string; name: string; vector: number[]; enrolledAt: number }

export function bestMatch(sample: number[], people: Person[]): { person: Person; score: number } | null {
  const probe = unit(sample);
  if (!probe) return null;
  const ranked = people.map((p) => ({ person: p, score: dot(probe, unit(p.vector) ?? probe.map(() => 0)) })).sort((a, b) => b.score - a.score);
  const best = ranked[0];
  if (!best || best.score < MIN_MATCH) return null;
  if (ranked[1] && best.score - ranked[1].score < MIN_SEPARATION) return null;
  return best;
}

/* ------------------------- Store ------------------------- */

// Never read or import templates from the earlier Guide store.
let people: Person[] = [];
const listeners = new Set<() => void>();
function notify() { listeners.forEach(fn => fn()); }
export function usePeople(): Person[] { return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => people); }
export function allPeople() { return people; }
export function addPerson(name: string, vector: number[]) {
  const template = unit(vector);
  if (!template || !name.trim() || people.length >= MAX_PEOPLE ||
      people.some(p => p.name.toLowerCase() === name.trim().toLowerCase())) return false;
  people = [...people, { id: Math.random().toString(36).slice(2), name: name.trim(),
    vector: template, enrolledAt: Date.now() }];
  notify();
  return true;
}
export function removePerson(id: string) {
  people.find(p => p.id === id)?.vector.fill(0);
  people = people.filter(p => p.id !== id);
  notify();
}
export function clearPeople() {
  for (const person of people) person.vector.fill(0);
  people = [];
  notify();
}

/* ------------------------- Embedding ------------------------- */

let model: Promise<{ run: (input: Float32Array) => Promise<Float32Array> }> | null = null;
function embedder() {
  if (!model) {
    model = (async () => {
      const lrt = await import('@litertjs/core');
      await lrt.loadLiteRt(asset('litert/'));
      const compiled = await lrt.loadAndCompile(asset('models/intel0095_float32.tflite'), { accelerator: 'wasm' });
      return {
        run: async (input: Float32Array) => {
          const t = new lrt.Tensor(input, [1, SIDE, SIDE, 3]);
          try {
            const out = await compiled.run(t);
            const tensors = (Array.isArray(out) ? out : Object.values(out)) as import('@litertjs/core').Tensor[];
            try { return Float32Array.from(tensors[0].toTypedArray() as Float32Array); }
            finally { tensors.forEach(x => x.delete()); }
          } finally { t.delete(); }
        }
      };
    })();
    model.catch(() => { model = null; });
  }
  return model;
}
export function preloadFaceModel() { return embedder(); }

export type FaceReading = { ok: true; vector: number[]; box: { x: number; y: number; w: number; h: number } } | { ok: false; reason: string };

/** Only a single consenting subject should be in the frame. */
export async function embedFace(frame: HTMLCanvasElement): Promise<FaceReading> {
  const lm = await faceLandmarker();
  const res = lm.detectForVideo(frame, videoTs());
  const faces = res.faceLandmarks ?? [];
  if (!faces.length) return { ok: false, reason: 'No face in view.' };
  if (faces.length !== 1) return { ok: false, reason: 'More than one person is visible. Try with one person in view.' };
  const W = frame.width, H = frame.height;
  const face = faces[0];
  if (face.length < 364) return { ok: false, reason: 'Face alignment was unavailable. Try a frontal view.' };
  const P = (i: number) => ({ x: face[i].x * W, y: face[i].y * H });
  const midp = (i: number, j: number) => { const a = P(i), b = P(j); return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; };
  const eyes = [midp(33, 133), midp(362, 263)].sort((a, b) => a.x - b.x);
  const mouth = [P(61), P(291)].sort((a, b) => a.x - b.x);
  const al = estimateAlignment([...eyes, P(1), ...mouth], W, H);
  if (!al) return { ok: false, reason: 'A full, frontal face is needed. Move closer and keep the camera steady.' };
  const crop = document.createElement('canvas');
  crop.width = SIDE; crop.height = SIDE;
  const ctx = crop.getContext('2d', { willReadFrequently: true })!;
  ctx.setTransform(al.a, al.b, -al.b, al.a, al.tx, al.ty);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(frame, 0, 0);
  const px = ctx.getImageData(0, 0, SIDE, SIDE).data;
  let sum = 0, sq = 0;
  const input = new Float32Array(SIDE * SIDE * 3);
  for (let i = 0, j = 0; i < px.length; i += 4, j += 3) {
    const g = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
    sum += g; sq += g * g;
    input[j] = px[i] / 127.5 - 1; input[j + 1] = px[i + 1] / 127.5 - 1; input[j + 2] = px[i + 2] / 127.5 - 1;
  }
  const n = SIDE * SIDE, mean = sum / n, variance = sq / n - mean * mean;
  px.fill(0);
  crop.width = 0;
  if (mean < 28 || mean > 228 || variance < 65) {
    input.fill(0);
    return { ok: false, reason: 'Lighting is too low or uneven for a confident match.' };
  }
  let vector: number[] | null;
  try {
    const out = await (await embedder()).run(input);
    vector = unit(out);
    out.fill(0);
  } finally { input.fill(0); }
  if (!vector) return { ok: false, reason: 'No usable face embedding was produced.' };
  const xs = face.map((p) => p.x * W), ys = face.map((p) => p.y * H);
  return { ok: true, vector, box: { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) } };
}

/** Self-test (open the app with ?selftest): runs a fixed synthetic input so results can be compared with desktop LiteRT. */
export async function faceModelSelfTest(): Promise<number[]> {
  const input = new Float32Array(SIDE * SIDE * 3);
  for (let i = 0; i < input.length; i++) input[i] = Math.sin(i * 0.001) * 0.8;
  return Array.from(await (await embedder()).run(input));
}
if (typeof location !== 'undefined' && location.search.includes('selftest')) (window as any).__faceSelfTest = faceModelSelfTest;
