import { asset } from '../../core/models';
import { Clip, decodeReferenceTemplates, LearnedSign, ReferenceSign } from './signs';

/* Bundled ISL material: 30 INCLUDE recordings (25 labels) and their landmark templates. */

export interface SignVideo { label: string; file: string; url: string }

let videos: Promise<SignVideo[]> | null = null;
export function signVideos(): Promise<SignVideo[]> {
  return (videos ??= fetch(asset('signs/manifest.json')).then((r) => r.json()).then((list: { label: string; file: string }[]) => {
    const seen = new Set<string>();
    return list.filter((x) => { const k = x.label.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
      .map((x) => ({ label: x.label, file: x.file, url: asset(`signs/${x.file}`) }));
  }).catch((e) => { videos = null; throw e; }));
}

let refs: Promise<ReferenceSign[]> | null = null;
export function referenceSigns(): Promise<ReferenceSign[]> {
  return (refs ??= fetch(asset('signs/reference_templates.bin')).then((r) => r.arrayBuffer()).then(decodeReferenceTemplates).catch((e) => { refs = null; throw e; }));
}

/** Words in a caption that have a sign clip (longest phrases first). */
export function signsInText(text: string, lib: SignVideo[]): SignVideo[] {
  const t = ` ${text.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ')} `;
  const found: { v: SignVideo; i: number }[] = [];
  for (const v of [...lib].sort((a, b) => b.label.length - a.label.length)) {
    const i = t.indexOf(` ${v.label.toLowerCase()} `);
    if (i >= 0 && !found.some((f) => i >= f.i && i < f.i + f.v.label.length + 1)) found.push({ v, i });
  }
  return found.sort((a, b) => a.i - b.i).map((f) => f.v);
}

/* User-taught phrases (up to 50), stored compactly on this device. */
const KEY = 'guide.signs.v1';
const round = (n: number) => Math.round(n * 1e4) / 1e4;

function compact(c: Clip): Clip {
  const p = (x: { x: number; y: number; z: number }) => ({ x: round(x.x), y: round(x.y), z: round(x.z) });
  return {
    durationMs: c.durationMs,
    frames: c.frames.map((f) => ({
      left: f.left && { wrist: p(f.left.wrist), palmScale: round(f.left.palmScale), shape: f.left.shape.map(p) },
      right: f.right && { wrist: p(f.right.wrist), palmScale: round(f.right.palmScale), shape: f.right.shape.map(p) },
      pose: f.pose.map((x) => (x ? p(x) : null))
    }))
  };
}

export function loadTaught(): LearnedSign[] { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { return []; } }
export function saveTaught(signs: LearnedSign[]) {
  localStorage.setItem(KEY, JSON.stringify(signs.slice(0, 50).map((s) => ({ ...s, examples: s.examples.map(compact) }))));
}
