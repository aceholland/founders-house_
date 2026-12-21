import type { GuideAid } from '../../core/profile';
import { astar, buildGraph, parseGeoJson } from '../routes/graph';
import { mergePin, Pin } from '../routes/pins';

export interface Visit { place: string; day: string; time: string }
export const sampleSlip = 'Lotus Clinic\nTuesday\n10:30 am';

export function extractVisit(text: string): Visit {
  const place = text.match(/(?:^|[\n,])\s*(?:place\s*[:\-]\s*)?([\p{L}\p{M} .'-]{1,70}?(?:clinic|hospital|health centre|अस्पताल|क्लिनिक))(?=\s|$|[,.-])/imu)?.[1]?.trim() ?? '';
  const day = text.match(/\b(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/i)?.[0] ?? '';
  const time = text.match(/\b(?:1[0-2]|0?[1-9]):[0-5]\d\s*[ap]m\b/i)?.[0] ?? '';
  return { place, day, time };
}

// A disconnected practice map at the equator. It never receives the user's GPS
// coordinates or writes reports to the real map. One degree here is ~111,195 m.
const toGeo = (x: number, y: number) => [x / 111195, y / 111195];
const map = parseGeoJson(JSON.stringify({ features: [
  [[0,0],[60,0]], [[60,0],[60,60]], [[60,0],[100,0],[100,60],[60,60]]
].map((path, i) => ({
  geometry: { type: 'LineString', coordinates: path.map(([x,y]) => toGeo(x,y)) },
  properties: { name: ['Approach', 'Main entrance', 'Side entrance'][i], incline: '0%', ...(i === 2 ? {} : {width: '2 m'}) }
})) }));
const [start, , end] = [...map.nodes.keys()];

export function sampleReports(now = Date.now()): Pin[] {
  const [lon,lat] = toGeo(60,30);
  const report = { kind: 'kerb' as const, source: 'manual' as const, lat, lon, created: now, lastConfirmed: now };
  return ['sample-a', 'sample-b'].reduce<Pin[]>((pins, id) => mergePin(pins, { ...report, confirmations: [id] }), []);
}

export function visitRoute(aid: GuideAid, reports: Pin[], width: number) {
  const graph = buildGraph(map, { ...aid, stepsAllowed: false }, reports, width);
  const route = astar(graph, start, end);
  if (!route) return null;
  const detour = route.edges.some(e => e.way.tags.name === 'Side entrance');
  return { detour, metres: Math.round(route.length), extra: Math.round(route.length - 120) };
}
