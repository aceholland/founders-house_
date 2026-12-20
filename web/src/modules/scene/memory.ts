import { useSyncExternalStore } from 'react';
import { onStopAll } from '../../core/feedback';
import { isRehearsal, onRehearsalChange } from '../../core/rehearsal';
import { buildGraph, follow, matchingLinks, tokens, type Link } from './knowledge';
export { tokens, linksFor, buildGraph } from './knowledge';

export interface Memory {
  id: string;
  place: string;
  note: string;
  objects: string[];
  at: number;
  vector: number[];
  source?: 'note' | 'camera' | 'observation' | 'legacy';
}

export interface MemoryResult { ok: boolean; message: string; id?: string }
const DIM = 384;
const LAMBDA = Math.LN2 / (3 * 24 * 3600 * 1000);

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
const AUTOMATIC_LIMIT = 30;
const MANUAL_LIMIT = 300;
const DUPLICATE_MS = 10 * 60_000;
const PRIVATE = 'For privacy, keep credentials, payment information, identifiers and images out of memories.';
const FAILED = 'Could not update this device’s storage. Nothing changed.';
const fail = (message: string): MemoryResult => ({ ok: false, message });

export function isSensitiveMemory(value: string): boolean {
  const t = value.normalize('NFKC').replace(/\p{Cf}/gu, '').toLowerCase();
  return /\b(?:pass\s*(?:word|code)|secret|pin|m?pin code|mpin|pincode|otp|cvv|cvc|u\s*p\s*i|payment|paid|bank account|account number|debit|credit card|card number|security code|verification code|one.time (?:password|code)|face\s*(?:id|print|embedding|template)|aadhaar|pan card|iban|ifsc|inr|rupees?|rs\.)\b/i.test(t)
    || /\b(?:[om]\s*[-.]?\s*t\s*[-.]?\s*p|p\s*[-.]?\s*i\s*[-.]?\s*n|upi\s*id|vpa|voice\s*(?:print|template)|biometric|passphrase|banking|card details|credit card|pay(?:ing)?|rs)\b/i.test(t)
    || /@|₹|[$€£]\s*\d|(?:\p{N}[\s.-]*){4,}|data:|https?:\/\/|base64|पिन|पासवर्ड|ओटीपी|भुगतान|रुपये|यूपीआई/u.test(t);
}

// Machine observations accept a closed vocabulary, not names, arbitrary OCR,
// raw media or face labels. The optional place is provided by the user.
const labels = new Set(('bicycle|car|motorcycle|airplane|bus|train|truck|boat|traffic light|fire hydrant|stop sign|parking meter|bench|' +
  'bird|cat|dog|horse|sheep|cow|elephant|bear|zebra|giraffe|backpack|umbrella|handbag|tie|suitcase|frisbee|skis|' +
  'snowboard|ball|kite|baseball bat|baseball glove|skateboard|surfboard|tennis racket|bottle|wine glass|cup|fork|' +
  'knife|spoon|bowl|banana|apple|sandwich|orange|broccoli|carrot|hot dog|pizza|donut|cake|chair|couch|plant|bed|' +
  'table|toilet|screen|laptop|mouse|remote|keyboard|phone|microwave|oven|toaster|sink|refrigerator|book|clock|vase|' +
  'scissors|teddy bear|hair drier|toothbrush|bag|keys|wallet|glasses|desk|sofa|shelf|cell phone|dining table').split('|'));
function safeLabels(objects: string[]) {
  return [...new Set(objects.filter(x => typeof x === 'string').map(x => x.toLowerCase().trim()).filter(x => labels.has(x)))].sort().slice(0, 16);
}

const withVector = (m: Omit<Memory, 'vector'>): Memory => ({
  ...m, vector: embed([m.note, m.place, ...m.objects].join(' '))
});

function load(): Memory[] {
  try {
    const data = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    if (!Array.isArray(data)) return [];
    const list: Memory[] = [];
    // Rebuild derived fields rather than trusting serialized indexes or vector dimensions.
    for (const m of data) {
      if (!m || typeof m.id !== 'string' || typeof m.note !== 'string' || !Number.isFinite(m.at) ||
          m.at < 0 || m.at > 8.64e15 || list.some(x => x.id === m.id)) continue;
      const place = typeof m.place === 'string' ? m.place : '';
      const objects = Array.isArray(m.objects) ? safeLabels(m.objects) : [];
      const source = ['camera', 'observation', 'note'].includes(m.source) ? m.source : 'legacy';
      const machine = source === 'camera' || source === 'observation' || (source === 'legacy' && /^seen:/i.test(m.note));
      const note = machine ? objects.join(', ') : m.note;
      if (!note || isSensitiveMemory(place + ' ' + note)) continue;
      list.push(withVector({id: m.id, place, note, objects, at: m.at, source: machine && source === 'legacy' ? 'camera' : source}));
    }
    return list.sort((a,b) => b.at - a.at);
  } catch { return []; }
}

let practice = isRehearsal();
let memories:Memory[] = practice ? [] : load();
let graph = buildGraph(memories);
let automatic = false;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const emit = () => listeners.forEach(fn => fn());

// Use the same graph in rehearsal, but never merge a sample sighting into
// personal history or expose a private note while showing the demo.
onRehearsalChange(()=>{
  const next=isRehearsal();
  if(practice===next)return;
  practice=next; automatic=false;
  memories=practice?[]:load();
  graph=buildGraph(memories);
  emit();
});

export const useMemories = () => useSyncExternalStore(subscribe, () => memories);
export const observationMemoryEnabled = () => automatic;
export const useObservationMemory = () => useSyncExternalStore(subscribe, observationMemoryEnabled);
export function setObservationMemory(value: boolean) {
  if (automatic === value) return;
  automatic = value;
  emit();
}
// The user can leave the memory screen before pressing Stop in another tool.
onStopAll(() => setObservationMemory(false));

function commit(next: Memory[]) {
  try {
    if (!practice && (typeof window !== 'undefined' || typeof localStorage !== 'undefined')) {
      if (!next.length) localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, JSON.stringify(next.map(({ vector: _, ...record }) => record)));
    }
  } catch { return false; }
  memories = next;
  graph = buildGraph(next);
  emit();
  return true;
}

function write(place: string, note: string, objects: string[], source: Memory['source'], editing?: Memory): MemoryResult {
  place = place.trim();
  note = note.trim();
  if (!note) return fail('Give me a note or a visible object to remember.');
  if (isSensitiveMemory(note + ' ' + place)) return fail(PRIVATE);
  if (note.length > 400 || place.length > 80) return fail('Use up to 400 characters for the note and 80 for the place.');
  const id = editing?.id ?? (globalThis.crypto?.randomUUID?.() ?? Date.now() + '-' + Math.random().toString(36).slice(2));
  const latest = withVector({id, place, note, objects, at: editing?.at ?? Date.now(), source});
  const next = [latest, ...memories.filter(m => m.id !== id)].sort((a,b) => b.at - a.at);
  if (source === 'observation') {
    let count = 0;
    if (!commit(next.filter(m => m.source !== 'observation' || ++count <= AUTOMATIC_LIMIT))) return fail(FAILED);
  } else {
    if (next.filter(m => m.source !== 'observation').length > MANUAL_LIMIT) return fail('Delete a note before saving another.');
    if (!commit(next)) return fail(FAILED);
  }
  return { ok: true, id, message: practice ? 'Saved for this practice session only.' : editing ? 'Memory updated.' : 'Saved on this device.' };
}

export function remember(place: string, note: string, objects: string[] = []): MemoryResult {
  const safe = safeLabels(objects);
  const camera = !note.trim() || (objects.length > 0 && /^seen:/i.test(note));
  return write(place, camera ? safe.join(', ') : note, safe, camera ? 'camera' : 'note');
}

export function rememberSpoken(utterance: string): MemoryResult {
  const note = utterance.trim().replace(/^(?:(?:hey )?riri[,\s]+)?(?:please )?(?:remember|save(?: a note)?|note|याद रखो|याद रखें)(?: this)?(?: that)?(?:\s*[,.:]\s*|\s+|$)/i, '')
    .replace(/^that\s+/i, '').trim();
  if (!note || /^(?:this\b|that\b|it\b|where\b|what\b|do not\b|don't\b|never\b|cancel\b|stop\b)|\?$/i.test(note)) {
    return fail('Say what to save, for example “Remember my keys are on the table.”');
  }
  return remember('', note);
}

export function rememberObservation(objects: string[], place = ''): MemoryResult {
  if (!automatic) return fail('Scene memory is off.');
  const safe = safeLabels(objects);
  if (!safe.length) return fail('No supported objects detected.');
  const cutoff = Date.now() - DUPLICATE_MS;
  // Compare the most recent sighting of each object, not every place it
  // visited. Returning A → B → A must not leave B as the latest location.
  const here=place.trim().toLowerCase();
  const fresh = safe.filter(x => {
    const recent=memories.find(m=>m.source==='observation' && m.at>cutoff && m.objects.includes(x));
    return !recent || (!!here && recent.place.toLowerCase()!==here);
  });
  if (!fresh.length) return fail('Already observed recently.');
  return write(place, fresh.join(', '), fresh, 'observation');
}

export function reviseMemory(id: string, note: string, place: string): MemoryResult {
  const item = memories.find(m => m.id === id);
  if (!item || item.source === 'observation' || item.source === 'camera') return fail('Choose an existing personal note.');
  return write(place, note, item.objects, 'note', item);
}

export function forget(id: string) {
  if (memories.some(m => m.id === id && m.source === 'observation')) setObservationMemory(false);
  return commit(memories.filter(m => m.id !== id));
}
export function forgetObservations() {
  setObservationMemory(false);
  return commit(memories.filter(m => m.source !== 'observation'));
}
export function forgetAll() {
  setObservationMemory(false);
  return commit([]);
}

// A shared hash bucket alone cannot establish evidence. Require real token overlap.
export function search(query: string, list = memories, now = Date.now()) {
  const q = embed(query);
  const terms = tokens(query);
  if (!terms.length || isSensitiveMemory(query)) return [];
  return list.map(m => {
    const words = new Set(tokens([m.note, m.place, ...m.objects].join(' ')));
    const overlap = terms.filter(t => words.has(t)).length;
    const freshness = 0.6 + 0.4 * Math.exp(-LAMBDA * Math.max(0, now - m.at));
    const score = overlap ? (overlap / terms.length + cosine(q, m.vector)) * freshness : 0;
    return {m, score};
  }).filter(hit => hit.score > 0.12).sort((a,b) => b.score - a.score || b.m.at - a.m.at);
}

export function ago(at: number, now = Date.now()): string {
  const s = Math.max(0, (now - at) / 1000);
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} minutes ago`;
  if (s < 86400) { const h = Math.round(s / 3600); return `${h} hour${h === 1 ? '' : 's'} ago`; }
  const d = Math.round(s / 86400);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}


export interface Recall { message: string; ids: string[] }
const none: Recall = { message: 'I have no saved memory that matches. Save a note or choose Remember this in Describe.', ids: [] };

function clock(at: number) {
  return new Date(at).toLocaleString('en-IN', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function citation(link: Link) {
  const subject = [link.object, link.relation, link.place].filter(Boolean).join(' ');
  const source = link.evidence === 'camera' ? 'Camera suggested' : link.evidence === 'legacy' ? 'Earlier saved text mentioned' : 'You noted';
  return source + ' “' + subject + '” ' + ago(link.at) + ' (' + clock(link.at) + ').';
}

function describe(links: Link[], prefix = ''): Recall {
  if (!links.length) return none;
  const ids = [...new Set(links.map(link => link.id))];
  return { ids, message: prefix + links.map(citation).join(' ') + ' Current location unverified.' };
}

export function recall(query: string): Recall {
  if (isSensitiveMemory(query)) return { message: PRIVATE, ids: [] };
  const q = query.toLowerCase().replace(/[?!।]/g, '').replace(/[’']/g, "'").replace(/\b(what|where)'s\b/g, '$1 is').trim();
  const cameraOnly = /\b(?:camera|detect(?:ed)?|sightings?|you (?:last )?(?:see|saw|spot|spotted))\b/.test(q);
  const history = /\b(?:history|previously|before|earlier)\b/.test(q);
  const topic = q.replace(/\b(?:my history|location history|history|previous|time|things|objects|items|around|location|look for|was there|last known)\b/g, '').trim();
  const eligible = (link: Link) => !cameraOnly || link.evidence === 'camera';
  if (/^(?:what|which)\b.*\b(?:on|at|in|inside|near|under|by|beside|around)\b/.test(q) || /क्या/.test(q)) {
    const places = matchingLinks(graph.byPlace, topic).filter(eligible);
    const seen = new Set<string>();
    const matches = places.filter(link => {
      const id = tokens(link.object).join(' ');
      if (seen.has(id)) return false;
      seen.add(id);
      // Do not report an old location when a newer record moved the object.
      return history || graph.byObject.get(id)?.find(eligible)?.id === link.id;
    });
    return describe(matches.slice(0, 5), 'From saved records. ');
  }
  const direct = matchingLinks(graph.byObject, topic).filter(eligible);
  if (history) return describe(direct.slice(0, 4), 'Most recent first. ');
  if (direct.length) return describe(follow(graph, direct[0]));
  const terms = tokens(topic);
  const hit = search(topic).find(({m}) => {
    const words = tokens([m.note, m.place, ...m.objects].join(' '));
    return terms.every(t => words.includes(t));
  });
  if (!hit || cameraOnly) return none;
  const {m} = hit;
  const source = m.source === 'note' ? 'You noted' : m.source === 'legacy' ? 'Earlier saved text mentioned' : 'Camera suggested';
  return { ids: [m.id], message: source + ' “' + m.note + '”' + (m.place ? ' at ' + m.place : '') +
    ', saved ' + ago(m.at) + ' (' + clock(m.at) + '). Current location unverified.' };
}

export const answer = (query: string) => recall(query).message;

// Approximate search is separate from graph answers. Retain only a reference to the
// chosen record, so deleting or changing a note invalidates a pending result.
export function relatedRecord(items:Memory[],scores:number[]):Memory|undefined {
  if(items.length!==scores.length || !scores.every(Number.isFinite))return;
  const order=scores.map((score,i)=>({score,i})).sort((a,b)=>b.score-a.score);
  if(!order.length || order[0].score<.48 || (order[1]&&order[0].score-order[1].score<.045))return;
  return items[order[0].i];
}
export async function similarMemory(query:string):Promise<Recall|null> {
  if(!query.trim()||isSensitiveMemory(query)||query.length>300||!tokens(query).length)return null;
  const snapshot=memories;
  const candidates=snapshot.filter(m=>!isSensitiveMemory(m.note+' '+m.place)).slice(0,24);
  if(!candidates.length)return null;
  try {
    const {android,liveActions}=await import('../../core/assistant');
    if(!liveActions()||snapshot!==memories)return null;
    const options=candidates.map(m=>[m.note,m.place,...m.objects].filter(Boolean).join(' ').slice(0,480));
    const {scores}=await android.score({query,options});
    if(snapshot!==memories)return null;
    const hit=relatedRecord(candidates,scores);
    if(!hit)return null;
    const source=hit.source==='note'?'your note':hit.source==='legacy'?'an earlier record':'a camera observation';
    return {ids:[hit.id],message:'Possible related memory from '+source+', '+ago(hit.at)+'. '+hit.note+
      (hit.place?' at '+hit.place:'')+'. Current location unverified.'};
  }catch{return null;}
}
