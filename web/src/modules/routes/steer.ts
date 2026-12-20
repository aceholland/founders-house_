import { useSyncExternalStore } from 'react';
import { bearing, distanceToRoute, haversine, LatLon, pointSegment } from './geo';
import { FeedbackEvent, Priority } from '../../core/feedback';
import { guidanceFix, travelCourse, validBearing } from '../../core/heading';
import type { Fix } from '../../core/sensors';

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
  if (!validBearing(headingDeg) || !validPoint(here) || !route.every(validPoint) || distanceToRoute(here, route) > 20) return null;
  const la = lookAheadPoint(here, route);
  if (!la || !Number.isFinite(la.remaining) || haversine(here, la.target) < .1) return null;
  const alphaDeg = relativeAngle(headingDeg, bearing(here, la.target));
  const curvature = (2 * Math.sin((alphaDeg * Math.PI) / 180)) / LOOK_AHEAD;
  const a = Math.abs(alphaDeg);
  const side = alphaDeg < 0 ? 'left' : 'right';
  const word: SteerCue['word'] = a < 15 ? 'on course' : a < 45 ? (`bear ${side}` as const) : a < 140 ? (`turn ${side}` as const) : 'turn around';
  return { alphaDeg, curvature, word, target: la.target, remaining: la.remaining };
}

function validPoint(p: LatLon) {
  return Number.isFinite(p.lat) && Math.abs(p.lat) <= 90 && Number.isFinite(p.lon) && Math.abs(p.lon) <= 180;
}

export interface RouteGuidance {
  status: 'unavailable' | 'off-route' | 'near' | 'waiting' | 'following';
  cue: SteerCue | null;
  message: string;
  event: FeedbackEvent | null;
}

/** A projection on the last route point alone says nothing about how far away
 * the user is. Check the radial distance and accuracy circle independently. */
export function routeGuidance(fix: Fix | null, points: LatLon[], compass: number | null, now = Date.now(), entrance?: string): RouteGuidance {
  const statusOnly = (status: RouteGuidance['status'], message: string): RouteGuidance => ({
    status, cue: null, message,
    event: { key: 'steer-' + status, message, priority: Priority.INFO, risk: .1, haptic: 'action' }
  });
  if (points.length < 2 || !points.every(validPoint) || points.every(p => haversine(points[0], p) < 1))
    return statusOnly('unavailable', 'Check the mapped route.');
  if (!guidanceFix(fix, now)) return statusOnly('unavailable', 'Directions paused. Waiting for an accurate GPS reading.');
  const offset = distanceToRoute(fix, points);
  if (offset > 20) return statusOnly('off-route', 'Possibly off the route. Pause and check your location.');
  const projected = lookAheadPoint(fix, points)!;
  const distance = haversine(fix, points[points.length - 1]);
  if (projected.remaining < LOOK_AHEAD && distance + fix.accuracy <= LOOK_AHEAD) {
    return statusOnly('near', 'Near the mapped destination. ' + (entrance || 'Check the entrance.'));
  }
  if (offset + fix.accuracy > 20 || projected.remaining < LOOK_AHEAD || fix.accuracy >= LOOK_AHEAD) {
    return statusOnly('waiting', 'Directions paused. Check your position on the route.');
  }
  const course = travelCourse(fix, now);
  const heading = course ?? compass;
  const cue = validBearing(heading) ? steerCue(fix, heading, points) : null;
  if (!cue) return statusOnly('waiting', 'Waiting for a direction. Hold the phone upright and facing forward.');
  const message = (course === null ? 'Relative to phone, ' : '') + cue.word +
    (cue.remaining > 20 ? `, about ${Math.round(cue.remaining / 10) * 10} metres to go` : '');
  const pan = cue.word === 'turn around' ? 0 : Math.sign(cue.alphaDeg);
  return { status: 'following', cue, message, event: cue.word === 'on course' ? null : {
    key: 'steer-' + cue.word, priority: Priority.INFO, risk: .1, message,
    haptic: pan < 0 ? 'turnLeft' : pan > 0 ? 'turnRight' : 'turnAround', pan
  } };
}

/** Classify every fix, but keep small angular oscillations and changing distance
 * estimates out of the spoken channel. A contradictory bearing immediately
 * withdraws the previous turn. Lost GPS and off-route warnings never wait. */
export class RouteCueGate {
  private accepted: SteerCue['word'] | null=null;
  private candidate: SteerCue['word'] | null=null;
  private since=0;
  private last=-Infinity;
  private basis='';

  reset(){this.accepted=null;this.candidate=null;this.last=-Infinity;this.basis='';}

  update(guide:RouteGuidance, now=Date.now()):RouteGuidance{
    if(guide.status!=='following'||!guide.cue||!Number.isFinite(now)){
      this.reset();
      return guide;
    }
    const relative=guide.message.startsWith('Relative to phone, ');
    const basis=relative?'phone':'movement';
    if(now<this.last||now-this.last>4000||this.basis!==basis)this.reset();
    this.last=now;this.basis=basis;
    const signed=guide.cue.alphaDeg;
    const angle=Math.abs(signed);
    const side=signed<0?'left':'right';
    let word=guide.cue.word;
    if(this.accepted==='on course'&&angle<19)word='on course';
    if(this.accepted==='bear '+side&&angle>=11&&angle<50)word=this.accepted;
    if(this.accepted==='turn '+side&&angle>=40&&angle<145)word=this.accepted;
    if(this.accepted==='turn around'&&angle>=135)word=this.accepted;
    if(word!==this.accepted){
      this.accepted=null;
      if(this.candidate!==word){this.candidate=word;this.since=now;}
      if(now-this.since<600){
        return {status:'waiting',cue:null,event:null,message:'Checking direction…'};
      }
      this.accepted=word;
    }
    this.candidate=null;
    const action=(relative?'Relative to phone, ':'')+word;
    const pan=word==='turn around'?0:Math.sign(signed);
    return {
      ...guide,cue:{...guide.cue,word},
      message:action+(guide.cue.remaining>20?', about '+Math.round(guide.cue.remaining/10)*10+' metres to go':''),
      event:word==='on course'?null:{key:'steer-'+word,priority:Priority.INFO,risk:.1,message:action,
        haptic:pan<0?'turnLeft':pan>0?'turnRight':'turnAround',pan}
    };
  }
}

/* Active route shared between Routes (planning) and Guide (walking with the camera). */
export interface ActiveRoute { name: string; points: LatLon[]; entrance?: string }
let active: ActiveRoute | null = null;
const listeners = new Set<() => void>();
export function setActiveRoute(r: ActiveRoute | null) { active = r; listeners.forEach((l) => l()); }
export function getActiveRoute() { return active; }
export function useActiveRoute() { return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => active); }
