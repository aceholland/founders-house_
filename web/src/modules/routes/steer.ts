import { useSyncExternalStore } from 'react';
import { bearing, haversine, LatLon, pointSegment } from './geo';

/*
 * Direction guidance that follows the way the user is moving (section 9.2 V1, math 4):
 * Project Guideline's target-point steering as pure pursuit. A target point is chosen a
 * look-ahead distance Ld along the route; alpha is the angle between the user's heading and
 * that point; curvature k = 2 sin(alpha) / Ld. The cue and the Soundscape-style audio beacon
 * (which changes tone when the user faces the right way) both come from alpha.
 */

export const LOOK_AHEAD = 8; // metres

export interface SteerCue { alphaDeg: number; curvature: number; word: 'on course' | 'bear left' | 'bear right' | 'turn left' | 'turn right' | 'turn around'; target: LatLon; remaining: number }

/** Point at distance `ahead` metres along the polyline from the projection of `here`. */
export function lookAheadPoint(here: LatLon, route: LatLon[], ahead = LOOK_AHEAD): { target: LatLon; remaining: number } | null {
  if (route.length < 2) return null;
  let best = { i: 0, t: 0, d: Infinity };
  for (let i = 0; i < route.length - 1; i++) {
    const r = pointSegment(here, route[i], route[i + 1]);
    if (r.d < best.d) best = { i, t: r.t, d: r.d };
  }
  const lerp = (a: LatLon, b: LatLon, t: number) => ({ lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t });
  let pos = lerp(route[best.i], route[best.i + 1], best.t);
  let left = ahead;
  let i = best.i;
  let remaining = haversine(pos, route[i + 1]);
  for (let k = i + 1; k < route.length - 1; k++) remaining += haversine(route[k], route[k + 1]);
  while (i < route.length - 1) {
    const seg = haversine(pos, route[i + 1]);
    if (seg >= left) return { target: lerp(pos, route[i + 1], left / Math.max(seg, 1e-9)), remaining };
    left -= seg;
    pos = route[i + 1];
    i++;
  }
  return { target: route[route.length - 1], remaining };
}

export function relativeAngle(fromHeading: number, toBearing: number): number {
  return ((toBearing - fromHeading + 540) % 360) - 180;
}

export function steerCue(here: LatLon, headingDeg: number, route: LatLon[]): SteerCue | null {
  const la = lookAheadPoint(here, route);
  if (!la) return null;
  const alphaDeg = relativeAngle(headingDeg, bearing(here, la.target));
  const curvature = (2 * Math.sin((alphaDeg * Math.PI) / 180)) / LOOK_AHEAD;
  const a = Math.abs(alphaDeg);
  const side = alphaDeg < 0 ? 'left' : 'right';
  const word: SteerCue['word'] = a < 15 ? 'on course' : a < 45 ? (`bear ${side}` as const) : a < 140 ? (`turn ${side}` as const) : 'turn around';
  return { alphaDeg, curvature, word, target: la.target, remaining: la.remaining };
}

/* Active route shared between Routes (planning) and Guide (walking with the camera). */
export interface ActiveRoute { name: string; points: LatLon[] }
let active: ActiveRoute | null = null;
const listeners = new Set<() => void>();
export function setActiveRoute(r: ActiveRoute | null) { active = r; listeners.forEach((l) => l()); }
export function getActiveRoute() { return active; }
export function useActiveRoute() { return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => active); }
