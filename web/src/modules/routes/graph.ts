import type { GuideAid } from '../../core/profile';
import { bearing, haversine, LatLon, pointSegment, turnWord } from './geo';
import { confidence, isConfirmed, isFresh, Pin } from './pins';

/*
 * Accessible routing on an OpenStreetMap graph (section 9.4 M2, math 3):
 * Known access, dimension and grade restrictions are hard limits. Unmeasured
 * segments are flagged for review. Reports may increase cost or block an edge.
 * A* with a straight-line heuristic (admissible because every cost is at least the length).
 */

export interface OsmNode extends LatLon { id: string; tags: Record<string, string> }
export interface OsmWay { id: string; nodes: string[]; tags: Record<string, string> }
export interface OsmData { nodes: Map<string, OsmNode>; ways: OsmWay[] }

function attrs(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of s.matchAll(/([\w:]+)="([^"]*)"/g)) out[m[1]] = m[2].replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  return out;
}

/** A small OSM XML reader (no DOM needed, so it also runs in tests). */
export function parseOsm(xml: string): OsmData {
  const nodes = new Map<string, OsmNode>();
  const ways: OsmWay[] = [];
  const re = /<(node|way)\b([^>]*?)(\/>|>([\s\S]*?)<\/\1>)/g;
  for (const m of xml.matchAll(re)) {
    const a = attrs(m[2]);
    const body = m[4] ?? '';
    const tags: Record<string, string> = {};
    for (const t of body.matchAll(/<tag\b([^>]*)\/>/g)) { const ta = attrs(t[1]); if (ta.k) tags[ta.k] = ta.v ?? ''; }
    if (m[1] === 'node') {
      const lat = Number(a.lat), lon = Number(a.lon);
      if (a.id && Number.isFinite(lat) && Number.isFinite(lon)) nodes.set(a.id, { id: a.id, lat, lon, tags });
    } else {
      const refs = [...body.matchAll(/<nd\b[^>]*ref="([^"]+)"/g)].map((r) => r[1]);
      if (a.id && refs.length >= 2) ways.push({ id: a.id, nodes: refs, tags });
    }
  }
  return { nodes, ways };
}

/** Parses an OpenSidewalks / GeoJSON LineString collection into the same structure. */
export function parseGeoJson(json: string): OsmData {
  const data = JSON.parse(json);
  const nodes = new Map<string, OsmNode>();
  const ways: OsmWay[] = [];
  const key = (c: number[]) => `${c[1].toFixed(7)},${c[0].toFixed(7)}`;
  (data.features ?? []).forEach((f: any, i: number) => {
    if (f?.geometry?.type !== 'LineString') return;
    const ids = (f.geometry.coordinates as number[][]).map((c) => {
      const id = key(c);
      if (!nodes.has(id)) nodes.set(id, { id, lat: c[1], lon: c[0], tags: {} });
      return id;
    });
    const tags: Record<string, string> = {};
    Object.entries(f.properties ?? {}).forEach(([k, v]) => { tags[k] = String(v); });
    if (!tags.highway) tags.highway = 'footway';
    if (ids.length >= 2) ways.push({ id: String(f.id ?? i), nodes: ids, tags });
  });
  return { nodes, ways };
}

const WALKABLE = new Set(['footway', 'path', 'pedestrian', 'steps', 'living_street', 'residential', 'service', 'track', 'crossing', 'cycleway', 'corridor', 'unclassified', 'tertiary']);

const ROUGHNESS: Record<string, number> = {
  asphalt: 0, concrete: 0, paved: 0.05, paving_stones: 0.25, sett: 0.5, cobblestone: 0.7, stone: 0.6,
  compacted: 0.45, fine_gravel: 0.55, gravel: 0.8, unpaved: 0.75, ground: 0.85, dirt: 0.85, grass: 1, sand: 1, mud: 1
};
const SMOOTHNESS: Record<string, number> = { excellent: -0.1, good: 0, intermediate: 0.2, bad: 0.5, very_bad: 0.8, horrible: 1 };

export interface Edge {
  from: string; to: string; way: OsmWay; length: number; grade: number; roughness: number;
  cost: number; blockedReason: string | null; pins: Pin[];
}

export interface Graph { nodes: Map<string, OsmNode>; adj: Map<string, Edge[]>; edges: Edge[] }

export function parseGrade(v: string | undefined): number | null {
  const m = v?.trim().match(/^[+-]?(\d+(?:\.\d+)?|\.\d+)\s*(%|°|deg)?$/i);
  if (!m) return null;
  const grade = Number(m[1]);
  return m[2] && m[2] !== '%' ? (grade >= 90 ? Infinity : Math.tan(grade * Math.PI / 180)) : grade / 100;
}

/** OSM's default unit is a metre. An ambiguous measure must stay unknown. */
export function parseWidth(v?: string): number | null {
  const m = v?.trim().toLowerCase().match(/^(\d+(?:\.\d+)?|\.\d+)\s*(m|mm|cm|ft|in|'|")?$/);
  if (!m) return null;
  const scale: Record<string, number> = { m: 1, mm: .001, cm: .01, ft: .3048, "'": .3048, in: .0254, '"': .0254 };
  return Number(m[1]) * scale[m[2] ?? 'm'];
}

function widths(t: OsmWay['tags']) {
  return [t.width, t['width:effective'], t.maxwidth, t['maxwidth:physical'], t['door:width'], t['entrance:width']]
    .map(parseWidth).filter((n): n is number => n !== null);
}

function lips(t: OsmWay['tags']) {
  return [t['kerb:height'], t['threshold:height'], t['door:threshold'], t.barrier === 'kerb' ? t.height : undefined]
    .map(parseWidth).filter((n): n is number => n !== null);
}

export const W_SLOPE = 400;
export const W_ROUGH = 1.5;

/** Endpoints matter in both directions, including the starting node. */
function barrier(t: OsmWay['tags'], aid: GuideAid, minWidth: number): string | null {
  if (t.access === 'private' || t.access === 'no' || t.foot === 'no' || t.foot === 'private') return 'no access';
  if (['wall', 'fence', 'retaining_wall', 'hedge', 'block'].includes(t.barrier)) return 'barrier';
  if (widths(t).some(w => w < minWidth)) return 'narrow opening';
  if ((parseGrade(t.incline) ?? 0) > aid.maxSlope) return 'steep slope';
  if (lips(t).some(high => high > Math.min(aid.maxRise, aid.maxDrop))) return 'high threshold or kerb';
  if (t.locked === 'yes' || t.entrance === 'no') return 'closed entrance';
  if (aid.stepsAllowed) return null;
  if (t.smoothness === 'impassable') return 'impassable surface';
  if (t.highway === 'steps' || t.steps === 'yes' || Number(t.step_count) > 0) return 'steps';
  if (t.kerb === 'raised' || (t.barrier === 'kerb' && t.kerb !== 'lowered' && t.kerb !== 'flush')) return 'raised kerb';
  if (t.barrier === 'turnstile' || t.barrier === 'stile' || t.barrier === 'kissing_gate') return t.barrier.replace('_', ' ');
  if (t.wheelchair === 'no') return 'not wheelchair accessible';
  return null;
}

/** A named place may be snapped to the nearest path, up to 60 m from the
 * actual entrance. Only report details of the selected graph node. */
export function entranceCheck(node: OsmNode, aid: GuideAid, widthCm: number): string {
  const t = node.tags;
  const blocked = barrier(t, aid, Math.max(aid.minWidthCm, widthCm) / 100);
  if (blocked) return 'Map warning at the destination. ' + blocked + '. Check another entrance.';
  if (!t.entrance && !t.door && t.barrier !== 'gate') {
    return 'The route ends at a map point. ' + (aid.stepsAllowed
      ? 'Confirm the actual entrance.' : 'Check the actual entrance for a ramp, threshold and clear width.');
  }
  const measured = widths(t);
  const parts = ['Mapped entrance.'];
  if (measured.length) parts.push('Reported width ' + Math.round(Math.min(...measured) * 100) + ' cm.');
  else parts.push('Width unknown.');
  if (t.wheelchair === 'limited') parts.push('Limited wheelchair access reported.');
  if (!aid.stepsAllowed && t.wheelchair !== 'yes') parts.push('Step-free access unverified.');
  if (lips(t).length) parts.push('Reported threshold ' + Math.round(Math.max(...lips(t)) * 100) + ' cm.');
  parts.push(aid.stepsAllowed ? 'Check the door before entering.' : 'Check the ramp, turning space and threshold before rolling.');
  return parts.join(' ');
}

export function buildGraph(osm: OsmData, aid: GuideAid, pins: Pin[] = [], widthCm = 70): Graph {
  const adj = new Map<string, Edge[]>();
  const edges: Edge[] = [];
  const minWidth = Math.max(aid.minWidthCm, widthCm) / 100;
  for (const way of osm.ways) {
    const t = way.tags;
    if (!WALKABLE.has(t.highway ?? '') && !t.footway) continue;
    if (t.access === 'private' || t.access === 'no' || t.foot === 'no') continue;
    const roughness = Math.max(0, (ROUGHNESS[t.surface ?? ''] ?? 0.1) + (SMOOTHNESS[t.smoothness ?? ''] ?? 0));
    const grade = parseGrade(t.incline) ?? 0;
    const wayBlock = barrier(t, aid, minWidth);
    const direction = t['oneway:foot'] ?? t['foot:oneway'];
    for (let i = 0; i < way.nodes.length - 1; i++) {
      const a = osm.nodes.get(way.nodes[i]);
      const b = osm.nodes.get(way.nodes[i + 1]);
      if (!a || !b) continue;
      const length = haversine(a, b);
      for (const [from, to] of [[a, b], [b, a]] as const) {
        const forward = from === a;
        const forbidden = forward
          ? direction === '-1' || t['foot:forward'] === 'no'
          : ['yes', 'true', '1'].includes(direction) || t['foot:backward'] === 'no';
        const block = wayBlock ?? barrier(from.tags, aid, minWidth) ?? barrier(to.tags, aid, minWidth)
          ?? (forbidden ? 'pedestrian one-way' : null);
        const e: Edge = { from: from.id, to: to.id, way, length, grade, roughness, cost: 0, blockedReason: block, pins: [] };
        edges.push(e);
        if (!adj.has(from.id)) adj.set(from.id, []);
        adj.get(from.id)!.push(e);
      }
    }
  }
  // Hazard pins snap to the nearest edge within 15 m and change its cost.
  for (const pin of pins) {
    if (!isFresh(pin)) continue;
    let best: Edge | null = null;
    let bestD = 15;
    for (const e of edges) {
      const d = pointSegment(pin, osm.nodes.get(e.from)!, osm.nodes.get(e.to)!).d;
      if (d < bestD) { bestD = d; best = e; }
    }
    if (!best) continue;
    for (const e of edges) if ((e.from === best.from && e.to === best.to) || (e.from === best.to && e.to === best.from)) e.pins.push(pin);
  }
  for (const e of edges) e.cost = edgeCost(e, aid);
  return { nodes: osm.nodes, adj, edges };
}

export function edgeCost(e: Edge, aid: GuideAid): number {
  if (e.blockedReason || e.grade > aid.maxSlope) return Infinity;
  let grade = e.grade;
  let rough = e.roughness;
  for (const p of e.pins) {
    const c = confidence(p);
    const wheels = !aid.stepsAllowed;
    if (p.kind === 'blocked' && isConfirmed(p)) return Infinity;
    if ((p.kind === 'step' || p.kind === 'kerb') && wheels && isConfirmed(p)) return Infinity;
    if (p.kind === 'blocked' || ((p.kind === 'step' || p.kind === 'kerb') && wheels)) rough += 4 * c; // candidate: avoid if possible
    if (p.kind === 'rough' || p.kind === 'bump') rough += (wheels ? 1.5 : 0.5) * c;
    if (p.kind === 'steep') grade += 0.06 * c;
    if (p.kind === 'obstacle') rough += 0.5 * c;
  }
  // A smoother detour can be preferable for wheels even when both routes
  // meet hard limits. Unmeasured surfaces remain possible and carry a cost.
  const wheels = !aid.stepsAllowed;
  if (wheels && e.way.tags.wheelchair === 'limited') rough += .5;
  if (wheels && ROUGHNESS[e.way.tags.surface] === undefined) rough += .15;
  const slopeEffort = wheels ? .35 * Math.min(1, grade / aid.maxSlope) ** 2 : 0;
  return e.length * (1 + W_SLOPE * Math.max(0, grade - aid.maxSlope) ** 2 + slopeEffort + W_ROUGH * rough * (wheels ? 1.5 : 1));
}

export interface Route { nodes: string[]; edges: Edge[]; length: number; cost: number }

export function surfaceReview(route: Route): string {
  const rough = route.edges.filter(e => e.roughness >= .45 || e.pins.some(p => p.kind === 'bump' || p.kind === 'rough'));
  const unmeasured = route.edges.filter(e => !Object.prototype.hasOwnProperty.call(ROUGHNESS, e.way.tags.surface));
  const metres = (edges: Edge[]) => Math.ceil(edges.reduce((s,e) => s + e.length, 0));
  const notes = [];
  // Include the material even on paved routes, with the actual distance
  // on each surface. A tag describes the map rather than present access.
  const lengths=new Map<string,number>();
  for(const edge of route.edges){
    const surface=edge.way.tags.surface;
    if(Object.prototype.hasOwnProperty.call(ROUGHNESS,surface))
      lengths.set(surface,(lengths.get(surface)??0)+edge.length);
  }
  if(lengths.size)notes.push('Mapped surfaces include '+Array.from(lengths.entries())
    .sort((a,b)=>b[1]-a[1]).slice(0,4)
    .map(([name,length])=>Math.max(1,Math.round(length))+' m of '+name.replaceAll('_',' ')).join(', ')+'.');
  if (rough.length) notes.push(`About ${metres(rough)} m on potentially uneven segments.`);
  if (unmeasured.length) notes.push(`Surface unknown on ${metres(unmeasured)} m.`);
  return notes.join(' ');
}

export function unverified(route: Route): string[] {
  const missing = [];
  if (route.edges.some(e => widths(e.way.tags).length === 0)) missing.push('width');
  if (route.edges.some(e => parseGrade(e.way.tags.incline) === null)) missing.push('slope');
  return missing;
}

class Heap<T> {
  private a: { k: number; v: T }[] = [];
  get size() { return this.a.length; }
  push(k: number, v: T) {
    const a = this.a; a.push({ k, v }); let i = a.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (a[p].k <= a[i].k) break; [a[p], a[i]] = [a[i], a[p]]; i = p; }
  }
  pop(): T | undefined {
    const a = this.a; if (!a.length) return undefined;
    const top = a[0].v; const last = a.pop()!;
    if (a.length) {
      a[0] = last; let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1; let m = i;
        if (l < a.length && a[l].k < a[m].k) m = l;
        if (r < a.length && a[r].k < a[m].k) m = r;
        if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m;
      }
    }
    return top;
  }
}

export function astar(g: Graph, start: string, goal: string): Route | null {
  const goalNode = g.nodes.get(goal);
  if (!goalNode || !g.nodes.get(start)) return null;
  const dist = new Map<string, number>([[start, 0]]);
  const prev = new Map<string, Edge>();
  const open = new Heap<string>();
  open.push(haversine(g.nodes.get(start)!, goalNode), start);
  const closed = new Set<string>();
  while (open.size) {
    const u = open.pop()!;
    if (u === goal) break;
    if (closed.has(u)) continue;
    closed.add(u);
    for (const e of g.adj.get(u) ?? []) {
      if (!Number.isFinite(e.cost)) continue;
      const nd = dist.get(u)! + e.cost;
      if (nd < (dist.get(e.to) ?? Infinity)) {
        dist.set(e.to, nd);
        prev.set(e.to, e);
        open.push(nd + haversine(g.nodes.get(e.to)!, goalNode), e.to);
      }
    }
  }
  if (!dist.has(goal)) return null;
  const edges: Edge[] = [];
  for (let at = goal; at !== start;) { const e = prev.get(at)!; edges.unshift(e); at = e.from; }
  return { nodes: [start, ...edges.map((e) => e.to)], edges, length: edges.reduce((s, e) => s + e.length, 0), cost: dist.get(goal)! };
}

/** Independent reachability check used by the 300-trip routing test (curbcut method). */
export function reachable(g: Graph, start: string): Set<string> {
  const seen = new Set([start]);
  const stack = [start];
  while (stack.length) {
    const u = stack.pop()!;
    for (const e of g.adj.get(u) ?? []) if (Number.isFinite(e.cost) && !seen.has(e.to)) { seen.add(e.to); stack.push(e.to); }
  }
  return seen;
}

export function nearestNode(g: Graph, p: LatLon, maxMetres = 80): string | null {
  let best: string | null = null;
  let bestD = maxMetres;
  for (const id of g.adj.keys()) {
    const d = haversine(p, g.nodes.get(id)!);
    if (d < bestD) { bestD = d; best = id; }
  }
  return best;
}

export interface Step { text: string; metres: number; at: string; pins: Pin[] }

function wayName(w: OsmWay): string {
  const t = w.tags;
  if (t.name) return t.name;
  if (t.footway === 'crossing' || t.highway === 'crossing') return `${t.crossing === 'traffic_signals' ? 'signalled ' : ''}crossing`;
  if (t.highway === 'steps') return 'steps';
  if (t.footway === 'sidewalk') return 'sidewalk';
  return t.highway === 'path' ? 'path' : 'footpath';
}

/** Turn-by-turn steps, grouping consecutive edges on the same way. */
export function routeSteps(g: Graph, r: Route): Step[] {
  const steps: Step[] = [];
  let i = 0;
  while (i < r.edges.length) {
    const first = r.edges[i];
    let metres = 0;
    const pins: Pin[] = [];
    let j = i;
    while (j < r.edges.length && r.edges[j].way.id === first.way.id) { metres += r.edges[j].length; pins.push(...r.edges[j].pins); j++; }
    let lead = 'Start on';
    if (i > 0) {
      const p = r.edges[i - 1];
      const inB = bearing(g.nodes.get(p.from)!, g.nodes.get(p.to)!);
      const outB = bearing(g.nodes.get(first.from)!, g.nodes.get(first.to)!);
      const w = turnWord(outB - inB);
      lead = w === 'continue straight' ? 'Continue onto' : `${w[0].toUpperCase()}${w.slice(1)} onto`;
    }
    const surface = first.way.tags.surface ? `, ${first.way.tags.surface.replace('_', ' ')}` : '';
    steps.push({ text: `${lead} the ${wayName(first.way)}${surface}`, metres, at: first.from, pins: Array.from(new Set(pins)) });
    i = j;
  }
  return steps;
}
