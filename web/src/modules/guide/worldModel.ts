import { FeedbackEvent, Priority } from '../../core/feedback';
import { nameOf, OBSTACLE_WEIGHT } from './estimate';

/*
 * Intelligent vision layer: a short-term world memory.
 *
 * The camera only sees where the phone (or head) points. When the user turns quickly, a danger
 * that was just seen (a car closing at speed) must not be forgotten in favour of whatever is now
 * in view (a plant). Each detection is converted from a camera bearing to a world bearing using
 * the device's yaw, tracked over time (distance, closing speed), and kept after it leaves the
 * view while its position is predicted forward. Priority always goes to the highest risk in the
 * world, in view or not: risk = class weight x closing factor / distance, with time-to-collision.
 */

export interface Sighting { label: string; cameraBearingDeg: number; metres: number | null }

export interface WorldTrack {
  id: number;
  label: string;
  bearing: number; // world bearing, degrees (relative to the yaw reference)
  metres: number | null;
  closing: number; // m/s, positive = approaching
  lastSeen: number;
  firstSeen: number;
  hits: number;
  inView: boolean;
}

export interface RankedTrack extends WorldTrack {
  predictedMetres: number | null;
  relativeDeg: number; // -180..180 from where the user faces now
  ttc: number | null;
  risk: number;
  where: string;
}

const VEHICLES = new Set(['car', 'bus', 'truck', 'motorcycle', 'bicycle', 'train']);
const MOVERS = new Set([...VEHICLES, 'person', 'dog', 'cow', 'horse', 'sheep', 'elephant', 'cat']);

/** How long a track is remembered after it was last seen (ms). */
export function keepMs(label: string, closing: number) {
  if (VEHICLES.has(label)) return closing > 1 ? 7000 : 4000;
  if (MOVERS.has(label)) return 4000;
  return 2500;
}

export function wrap(deg: number) { return ((deg + 540) % 360) - 180; }

export function whereWords(rel: number): string {
  const a = Math.abs(rel);
  const side = rel < 0 ? 'left' : 'right';
  if (a < 20) return 'ahead';
  if (a < 60) return `ahead on your ${side}`;
  if (a < 120) return `on your ${side}`;
  if (a < 160) return `behind you on the ${side}`;
  return 'behind you';
}

export class WorldModel {
  private tracks: WorldTrack[] = [];
  private nextId = 1;
  constructor(private fovDeg = 60) {}

  reset() { this.tracks = []; }
  all() { return this.tracks; }

  /** Feed one camera frame. `yaw` is the device yaw in degrees (null when unknown). */
  update(sightings: Sighting[], yaw: number | null, now: number) {
    const y = yaw ?? 0;
    const half = this.fovDeg / 2;
    this.tracks.forEach((t) => { t.inView = Math.abs(wrap(t.bearing - y)) < half - 3; });
    const used = new Set<number>();
    for (const s of sightings) {
      if (OBSTACLE_WEIGHT[s.label] === undefined) continue;
      const bearing = wrap(y + s.cameraBearingDeg);
      let best: WorldTrack | null = null;
      let bestScore = Infinity;
      for (const t of this.tracks) {
        if (t.label !== s.label || used.has(t.id)) continue;
        const dt = (now - t.lastSeen) / 1000;
        const ang = Math.abs(wrap(t.bearing - bearing));
        const predicted = t.metres === null ? null : t.metres - t.closing * dt;
        const dd = predicted !== null && s.metres !== null ? Math.abs(predicted - s.metres) / Math.max(1, s.metres) : 0.3;
        if (ang > 18 + 20 * Math.min(1, dt) || dd > 0.6) continue;
        const score = ang / 18 + dd;
        if (score < bestScore) { bestScore = score; best = t; }
      }
      if (best) {
        used.add(best.id);
        const dt = Math.max(0.05, (now - best.lastSeen) / 1000);
        if (s.metres !== null && best.metres !== null) {
          const rate = (best.metres - s.metres) / dt;
          // Smooth the closing speed; single-camera ranges are noisy.
          best.closing = best.hits < 2 ? rate * 0.5 : best.closing * 0.65 + rate * 0.35;
          best.metres = best.metres * 0.4 + s.metres * 0.6;
        } else if (s.metres !== null) best.metres = s.metres;
        best.bearing = wrap(best.bearing + wrap(bearing - best.bearing) * 0.6);
        best.lastSeen = now; best.hits++; best.inView = true;
      } else {
        const t: WorldTrack = { id: this.nextId++, label: s.label, bearing, metres: s.metres, closing: 0, lastSeen: now, firstSeen: now, hits: 1, inView: true };
        this.tracks.push(t);
        used.add(t.id);
      }
    }
    // Forget tracks that are stale, or that have passed the user.
    this.tracks = this.tracks.filter((t) => {
      const age = now - t.lastSeen;
      if (age > keepMs(t.label, t.closing)) return false;
      if (t.metres !== null && t.metres - Math.max(0, t.closing) * (age / 1000) < -1) return false;
      return true;
    });
  }

  ranked(yaw: number | null, now: number): RankedTrack[] {
    const y = yaw ?? 0;
    return this.tracks.filter((t) => t.hits >= 2 || t.inView).map((t) => {
      const age = (now - t.lastSeen) / 1000;
      const predictedMetres = t.metres === null ? null : Math.max(0.3, t.metres - Math.max(0, t.closing) * age);
      const closing = t.closing > 0.6 ? t.closing : 0;
      const ttc = closing > 0 && predictedMetres !== null ? predictedMetres / closing : null;
      const weight = OBSTACLE_WEIGHT[t.label] ?? 1;
      const dist = predictedMetres ?? 6;
      const rel = wrap(t.bearing - y);
      const facing = Math.abs(rel) < 30 ? 1.4 : 1;
      // Memory fades slowly, but a closing vehicle keeps nearly full priority.
      const fade = t.inView ? 1 : Math.max(0.5, 1 - age / (keepMs(t.label, t.closing) / 1000)) * (closing ? 1 : 0.6);
      const risk = (weight * facing * (1 + closing / 3)) / Math.max(0.5, dist) * fade + (ttc !== null ? 3 / Math.max(0.5, ttc) : 0);
      return { ...t, predictedMetres, relativeDeg: rel, ttc, risk, where: whereWords(rel) };
    }).sort((a, b) => b.risk - a.risk);
  }

  /** An alert for the top-risk object when it is no longer in view (otherwise the camera alert handles it). */
  memoryAlert(yaw: number | null, now: number, inViewTopRisk: number): FeedbackEvent | null {
    const top = this.ranked(yaw, now)[0];
    if (!top || top.inView || top.risk <= inViewTopRisk) return null;
    const vehicleClosing = VEHICLES.has(top.label) && top.closing > 1;
    if (!vehicleClosing && (top.predictedMetres ?? 99) > 3) return null;
    const m = top.predictedMetres;
    const band = m === null ? '' : `, about ${m < 10 ? Math.max(1, Math.round(m)) : Math.round(m / 5) * 5} metres`;
    const urgent = top.ttc !== null && top.ttc < 3.5;
    const name = nameOf(top.label);
    return {
      key: `world-${top.id}-${top.where}-${urgent ? 'u' : 'w'}`,
      priority: urgent ? Priority.DANGER : Priority.WARNING,
      message: `${urgent ? 'STOP, ' : ''}${name[0].toUpperCase()}${name.slice(1)} ${vehicleClosing ? 'approaching' : ''} ${top.where}${band}`.replace(/\s+/g, ' ').trim(),
      risk: 40 + top.risk,
      haptic: urgent ? 'stop' : 'near',
      pan: Math.max(-1, Math.min(1, top.relativeDeg / 90))
    };
  }

  /** "What's around me", including things remembered from the last few seconds. */
  describe(yaw: number | null, now: number): string {
    const list = this.ranked(yaw, now).slice(0, 5);
    if (!list.length) return 'Nothing tracked around you right now.';
    return list.map((t) => {
      const m = t.predictedMetres === null ? '' : `, about ${Math.max(1, Math.round(t.predictedMetres))} metres`;
      const moving = t.closing > 1 ? ', approaching' : '';
      return `${nameOf(t.label)} ${t.where}${m}${moving}${t.inView ? '' : ' (seen a moment ago)'}`;
    }).join('. ') + '.';
  }
}
