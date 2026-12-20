import { indexedLabels, matchingTerms } from './words';
import { asset } from '../../core/models';
import { Clip, clipValid, decodeReferenceTemplates, LearnedSign, ReferenceSign } from './signs';

/* Bundled ISL material: 30 INCLUDE recordings (25 labels) and their landmark templates. */

export interface SignVideo { label: string; file: string; url: string; alternatives?: string[] }

let videos: Promise<SignVideo[]> | null = null;
export function signVideos(): Promise<SignVideo[]> {
  return (videos ??= fetch(asset('signs/manifest.json')).then((r) => r.json()).then((list: { label: string; file: string }[]) => {
    const entries = new Map<string,SignVideo>();
    for (const {label,file} of list) {
      const url = asset('signs/' + file);
      const first = entries.get(label);
      if (first) (first.alternatives ??= []).push(url);
      else entries.set(label,{label,file,url});
    }
    return [...entries.values()];
  }));
}

let refs: Promise<ReferenceSign[]> | null = null;
export function referenceSigns(): Promise<ReferenceSign[]> {
  return (refs ??= fetch(asset('signs/reference_templates.bin')).then((r) => r.arrayBuffer()).then(decodeReferenceTemplates));
}

/** Words in a caption that have a sign clip (longest phrases first). */
export function signsInText(text: string, lib: SignVideo[]): SignVideo[] {
  return matchingTerms(text, indexedLabels(lib));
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

export function loadTaught(): LearnedSign[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    if (!Array.isArray(data)) return [];
    return data.slice(0, 50).filter(item => {
      try {
        return typeof item?.label === 'string' && item.label.trim() && typeof item.id === 'string'
          && Array.isArray(item.examples) && item.examples.length >= 2 && item.examples.length <= 3 && item.examples.every(clipValid);
      } catch { return false; }
    });
  } catch { return []; }
}
export function saveTaught(signs: LearnedSign[]) {
  localStorage.setItem(KEY, JSON.stringify(signs.slice(0, 50).map((s) => ({ ...s, examples: s.examples.map(compact) }))));
}
