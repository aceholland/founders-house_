import type { Memory } from './memory';

// A graph is a projection of explicitly saved text, never a second database.
// Rebuilding on each write makes removal, correction and upgrades deterministic.
const aliases: Record<string, string> = {
  key: 'keys', keychain: 'keys', चाबी: 'keys', चाबियाँ: 'keys', चाबियां: 'keys', chabi: 'keys', chaabi: 'keys',
  spectacles: 'glasses', specs: 'glasses', eyeglasses: 'glasses', चश्मा: 'glasses', chashma: 'glasses',
  mobile: 'phone', cellphone: 'phone', cell: 'phone', फोन: 'phone', फ़ोन: 'phone', मोबाइल: 'phone',
  wallet: 'purse', बटुआ: 'purse', पर्स: 'purse', pills: 'medicine', tablets: 'medicine', दवा: 'medicine',
  दवाई: 'medicine', sofa: 'couch', सोफा: 'couch', desk: 'table', मेज़: 'table', मेज: 'table', टेबल: 'table',
  रसोई: 'kitchen', किचन: 'kitchen', backpack: 'bag', बैग: 'bag', कुर्सी: 'chair', दराज: 'drawer',
  अलमारी: 'cupboard', फ्रिज: 'fridge', refrigerator: 'fridge', shelves: 'shelf', शेल्फ: 'shelf',
  बिस्तर: 'bed', दरवाज़ा: 'door', दरवाजा: 'door', रिमोट: 'remote', किताब: 'book', tv: 'screen'
};
const canonical = new Set(Object.values(aliases));
const ignore = new Set(('the a an my your i me you this that please where when what which how did do does can have has had ' +
  'is are am was were been to it of at on in inside into by next near under beside behind and from for there ' +
  'put leave left keep kept saw see seen last previously before earlier now today yesterday find tell remember saved ' +
  'note notes memory about detect detected camera show moved placed store stored spot spotted sighting sightings ' +
  'mera meri kahan kahaan मेरी मेरा मैंने मेरे है हैं क्या कहाँ कहां रखा रखी थे था थी में पर को').split(' '));
const normalize = (s: string) => s.normalize('NFC').toLowerCase().replace(/\b(?:cell|mobile) phone\b/g, 'phone')
  .replace(/\bkey (?:chain|ring)\b/g, 'keys').replace(/\beye glasses\b/g, 'glasses').replace(/\bliving room\b/g, 'livingroom')
  .replace(/\b(?:can|could|would) you (?:remind|tell|show) me\b/g,'').replace(/\bwhen did you last\b/g,'');

export function tokens(text: string): string[] {
  return normalize(text).replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').split(' ').filter(w => w && !ignore.has(w)).map(w => {
    if (Object.prototype.hasOwnProperty.call(aliases, w)) return aliases[w];
    if (canonical.has(w)) return w;
    const one = w.length > 3 && /[^su]s$/.test(w) ? w.slice(0, -1) : w;
    return Object.prototype.hasOwnProperty.call(aliases, one) ? aliases[one] : one;
  });
}

const key = (label: string) => tokens(label).join(' ');
const clean = (phrase: string) => phrase.trim().replace(/^(?:(?:my|the|a|an|your|मेरी|मेरा|मेरे)\s+)+/i, '')
  .replace(/\s+(?:is|are|was|were|has been|have been)$/i, '').trim();

export type Link = {
  object: string;
  relation: string;
  place: string;
  at: number;
  id: string;
  evidence: 'note' | 'camera' | 'legacy';
};

function splitStatement(sentence: string) {
  // Extract only common location patterns. Keep the original note as the source
  // for everything else, including questions and negative or uncertain statements.
  if (/\b(?:not|no longer|maybe|perhaps|might|could|never|don.?t|didn.?t|isn.?t|aren.?t)\b|नहीं|\?/i.test(sentence)) return [];
  const plain = sentence.trim().replace(/^(?:i(?:'ve| have)?\s+)?(?:left|put|kept|placed|moved|saw|stored|found)\s+/i, '')
    .replace(/\s+from\s+.+?\s+to\s+/i, ' at ').replace(/\s+to\s+/i, m => /\bnext to\b/i.test(sentence) ? m : ' at ')
    .replace(/^(?:मैंने\s+)?(?:मेरी|मेरा|मेरे)?\s*/, '').replace(/\s+(?:today|yesterday|just now)$/i, '');
  const hi = plain.match(/^(\S+)\s+(.+?)\s+(में|पर|के पास|के नीचे)(?:\s+.*)?$/u);
  if (hi) return [hi[1], hi[3], hi[2]];
  return plain.split(/\s+(next to|on top of|underneath|in front of|inside|into|beside|near|under|above|behind|on|in|at|by)\s+/i);
}

// Keep a shared subject list ("keys and wallet in my bag") intact, but
// recognise a second location claim in the same spoken sentence.
function statements(note:string) {
  const clauses:string[]=[];
  for(const sentence of note.split(/[.;।]/)){
    const chunks=sentence.split(/\s*,?\s+and\s+(?:then\s+)?|,\s+/i);
    let clause=chunks[0];
    for(const chunk of chunks.slice(1)){
      if(splitStatement(clause).length>=3 && splitStatement(chunk).length>=3){
        clauses.push(clause);
        clause=chunk;
      }else clause+=' and '+chunk;
    }
    clauses.push(clause);
  }
  return clauses;
}

export function linksFor(m: Memory): Link[] {
  const result: Link[] = [];
  const add = (object: string, relation: string, place: string, evidence: Link['evidence']) => {
    if (!object || !key(object) || (place && key(place) === key(object))) return;
    result.push({ object, relation, place, evidence, id: m.id, at: m.at });
  };
  const cameraOnly = m.source === 'camera' || m.source === 'observation' ||
    (!m.source && !!m.objects.length && /^seen:/i.test(m.note));
  if (!cameraOnly) {
    for (const clause of statements(m.note)) {
      const parts = splitStatement(clause);
      if (!parts.length) continue;
      const source = !m.source || m.source === 'legacy' ? 'legacy' : 'note';
      let objects = clean(parts[0]).split(/\s+and\s+|,\s*/i).map(clean);
      for (let i = 1; i + 1 < parts.length; i += 2) {
        const place = clean(parts[i + 1]);
        for (const subject of objects) add(subject, parts[i].toLowerCase(), place, source);
        objects = [place];
      }
      if (m.place || parts.length === 1) {
        for (const subject of objects) add(subject, m.place ? 'at' : '', m.place, source);
      }
    }
  }
  for (const label of m.objects) add(label, m.place ? 'at or near' : '', m.place, 'camera');
  return result;
}

export function buildGraph(list: Memory[]) {
  const byObject = new Map<string, Link[]>();
  const byPlace = new Map<string, Link[]>();
  const edges = new Map<string, Link[]>();
  const append = (index: Map<string, Link[]>, id: string, edge: Link) => {
    const current = index.get(id);
    if (current) current.push(edge); else index.set(id, [edge]);
  };
  for (const m of [...list].sort((a, b) => b.at - a.at)) {
    const links = linksFor(m);
    edges.set(m.id, links);
    for (const link of links) {
      append(byObject, key(link.object), link);
      if (link.place) append(byPlace, key(link.place), link);
    }
  }
  return { byObject, byPlace, edges };
}
export type Graph = ReturnType<typeof buildGraph>;

/** Only exact canonical nodes can bridge records. Do not join two places
 * because they have one word in common, or assume nearby objects are related. */
export function follow(graph: Graph, first: Link): Link[] {
  const visited = new Set([key(first.object)]);
  const route = [first];
  while (route.length < 4) {
    const id = key(route[route.length - 1].place);
    if (!id || visited.has(id)) break;
    visited.add(id);
    const next = graph.byObject.get(id)?.[0];
    if (!next || !next.place || visited.has(key(next.place))) break;
    route.push(next);
  }
  return route;
}

export function matchingLinks(index: Map<string, Link[]>, query: string): Link[] {
  const terms = tokens(query);
  if (!terms.length) return [];
  const exact = index.get(terms.join(' '));
  if (exact) return exact;
  return Array.from(index).filter(([label]) => {
    const words = label.split(' ');
    return terms.every(term => words.includes(term));
  }).flatMap(([, links]) => links).sort((a,b) => b.at - a.at);
}
