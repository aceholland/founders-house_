import { useSyncExternalStore } from 'react';

/*
 * Scene memory (sections 2.4 and 9.2 V4). Only short text summaries and their embeddings are
 * stored on the device, never images or video. Retrieval ranks by cosine similarity with a
 * time-decay weight so recent memories rank higher:
 *   score = cos(q, m) * (0.6 + 0.4 * exp(-lambda * age))
 * The embedding is a small hashed bag of words and word pairs, with synonym folding.
 */

export interface Memory {
  id: string;
  place: string;
  note: string;
  objects: string[];
  at: number;
  vector: number[];
}

const DIM = 384;
const LAMBDA = Math.LN2 / (3 * 24 * 3600 * 1000); // half weight after three days

const STOP = new Set(['the', 'a', 'an', 'my', 'is', 'are', 'i', 'did', 'do', 'where', 'what', 'leave', 'left', 'put', 'kept',
  'on', 'in', 'at', 'of', 'to', 'it', 'me', 'have', 'has', 'was', 'were', 'last', 'saw', 'see', 'find', 'remember', 'mera', 'meri', 'kahan', 'कहाँ', 'मेरी', 'मेरा', 'है', 'रखी', 'रखा']);
const SYNONYMS: Record<string, string> = {
  key: 'keys', keychain: 'keys', चाबी: 'keys', spectacles: 'glasses', specs: 'glasses', चश्मा: 'glasses',
  mobile: 'phone', cellphone: 'phone', 'cell': 'phone', फोन: 'phone', wallet: 'purse', बटुआ: 'purse',
  pills: 'medicine', tablets: 'medicine', दवा: 'medicine', दवाई: 'medicine', remote: 'remote', sofa: 'couch',
  table: 'table', desk: 'table', मेज़: 'table', kitchen: 'kitchen', रसोई: 'kitchen', bedroom: 'bedroom', bag: 'bag', backpack: 'bag'
};

const CANONICAL = new Set(Object.values(SYNONYMS));

function stem(w: string): string {
  if (Object.prototype.hasOwnProperty.call(SYNONYMS, w)) return SYNONYMS[w];
  if (CANONICAL.has(w)) return w;
  const single = w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w;
  return Object.prototype.hasOwnProperty.call(SYNONYMS, single) ? SYNONYMS[single] : single;
}

export function tokens(text: string): string[] {
  return text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w && !STOP.has(w)).map(stem);
}

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export function embed(text: string): number[] {
  const v = new Array(DIM).fill(0);
  const t = tokens(text);
  t.forEach((w, i) => {
    v[hash(w) % DIM] += 1;
    if (i > 0) v[hash(`${t[i - 1]} ${w}`) % DIM] += 0.5;
  });
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => x / n);
}

export function cosine(a: number[], b: number[]) {
  let d = 0;
  for (let i = 0; i < a.length; i++) d += a[i] * b[i];
  return d;
}

const KEY = 'guide.memory.v1';
function load(): Memory[] {
  try {
    const saved: Memory[] = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    // Regenerate the old vectors once on load so existing Hindi notes are searchable.
    return saved.map(m => ({ ...m, vector: embed(`${m.note} ${m.place} ${m.objects.join(' ')}`) }));
  } catch { return []; }
}
let memories: Memory[] = load();
const listeners = new Set<() => void>();
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(memories)); } catch { /* ignore */ }
  listeners.forEach((l) => l());
}

export function useMemories(): Memory[] {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => memories);
}

export function remember(place: string, note: string, objects: string[]) {
  const text = `${note} ${place} ${objects.join(' ')}`;
  memories = [{ id: Math.random().toString(36).slice(2, 10), place, note, objects, at: Date.now(), vector: embed(text) }, ...memories].slice(0, 300);
  save();
}

export function forget(id: string) { memories = memories.filter((m) => m.id !== id); save(); }
export function forgetAll() { memories = []; save(); }

export function search(query: string, list = memories, now = Date.now()) {
  const q = embed(query);
  return list.map((m) => ({ m, score: cosine(q, m.vector) * (0.6 + 0.4 * Math.exp(-LAMBDA * (now - m.at))) }))
    .filter((x) => x.score > 0.12)
    .sort((a, b) => b.score - a.score);
}

export function ago(at: number, now = Date.now()): string {
  const s = Math.max(0, (now - at) / 1000);
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} minutes ago`;
  if (s < 86400) { const h = Math.round(s / 3600); return `${h} hour${h === 1 ? '' : 's'} ago`; }
  const d = Math.round(s / 86400);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}

export function answer(query: string): string {
  const hits = search(query);
  if (!hits.length) return 'I have no saved memory that matches. Save one with "Remember this".';
  const m = hits[0].m;
  return `${m.note}${m.place ? `, in the ${m.place}` : ''}. Saved ${ago(m.at)}.`;
}
