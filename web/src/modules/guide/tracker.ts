/*
 * Constant-velocity Kalman filter on range and range-rate for each tracked obstacle
 * (section 9.2 V1, math 2). TTC = z / v_close, ported from the Android ClosingObstacleTracker.
 */

export interface TrackBox { label: string; left: number; top: number; right: number; bottom: number }

interface Track {
  box: TrackBox; time: number; first: number; count: number;
  range: number; rate: number; p00: number; p01: number; p11: number;
  recent: number[];
}

// Require independent changes in measured range. One resized detection
// can move the filter's predicted velocity for several later frames.
function persistentChange(t: Track, sign: 1 | -1) {
  const z = t.recent;
  if (z.length < 4 || (z[z.length-1]-z[0])*sign <= .04*z[0]) return false;
  let steps = 0;
  for (let i=1; i<z.length; i++) {
    const delta = (z[i]-z[i-1])*sign;
    if (delta < -.06*z[i-1]) return false;
    if (delta > .005*z[i-1]) steps++;
  }
  return steps >= 2;
}

function area(b: TrackBox) { return Math.max(0, b.right - b.left) * Math.max(0, b.bottom - b.top); }
function iou(a: TrackBox, b: TrackBox) {
  const w = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
  const h = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  return (w * h) / Math.max(1e-4, area(a) + area(b) - w * h);
}

export class ClosingTracker {
  private tracks: Track[] = [];
  reset() { this.tracks = []; }

  /** Positive evidence of increasing range, never inferred from a missing TTC.
   * For on-demand scene questions only. Never de-escalates an alert. */
  receding(index:number) {
    const t=this.tracks[index];
    return !!t && t.count>=5 && t.time-t.first>=600 && t.range>0 &&
      t.rate-2*Math.sqrt(t.p11)>.4 && persistentChange(t, 1);
  }

  /** Returns a time-to-collision in seconds (or null) for each input, in order. */
  update(objects: { box: TrackBox; z: number }[], now: number): (number | null)[] {
    if (!Number.isFinite(now)) { this.reset(); return objects.map(() => null); }
    if (this.tracks.some((t) => now <= t.time || now - t.time > 650)) this.reset();
    const matches = objects.map(({ box, z }) => this.tracks.filter((t) => {
      if (!Number.isFinite(z) || z<=0 || t.count===0) return false;
      const s = (now - t.time) / 1000;
      return t.box.label === box.label && iou(t.box, box) >= 0.3 && Math.abs(z - t.range - s * t.rate) <= 0.35 + 4 * s;
    }));
    const counts = new Map<Track, number>();
    matches.flat().forEach((t) => counts.set(t, (counts.get(t) ?? 0) + 1));
    this.tracks = objects.map(({ box, z }, i) => {
      const old = matches[i].length === 1 && counts.get(matches[i][0]) === 1 ? matches[i][0] : null;
      const valid = Number.isFinite(z) && z>0;
      if (!old) return { box, time: now, first: now, count: valid?1:0, range: valid?z:0, rate: 0,
        p00: 0.08, p01: 0, p11: 4, recent: valid?[z]:[] };
      const dt = (now - old.time) / 1000;
      const dt2 = dt * dt;
      const q = 1.6;
      const a = old.p00 + 2 * dt * old.p01 + dt2 * old.p11 + (q * dt2 * dt2) / 4;
      const b = old.p01 + dt * old.p11 + (q * dt2 * dt) / 2;
      const c = old.p11 + q * dt2;
      const noise = 0.08 + 0.06 * z; // single-camera range is noisier than metric depth
      const k0 = a / (a + noise * noise);
      const k1 = b / (a + noise * noise);
      const predicted = old.range + dt * old.rate;
      const err = z - predicted;
      return {
        recent: [...old.recent.slice(-4), z],
        box, time: now, first: old.first, count: old.count + 1, range: predicted + k0 * err, rate: old.rate + k1 * err,
        p00: (1 - k0) * a, p01: (1 - k0) * b, p11: Math.max(0, c - k1 * b)
      };
    });
    return this.tracks.map((t) => {
      const closing = -t.rate - 2 * Math.sqrt(t.p11);
      return t.count >= 4 && now - t.first >= 350 && closing > 0.4 && t.range > 0 &&
        persistentChange(t, -1) ? t.range / closing : null;
    });
  }
}
