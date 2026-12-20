import { FeedbackEvent, Priority } from '../../core/feedback';
import { hazardHaptic } from '../../core/haptics';
import { Direction, OBSTACLE_WEIGHT, nameOf } from './estimate';

/*
 * Single top-risk prioritizer and the software shield (sections 2.1 and 9.2 V1, math 6).
 * risk = class weight * in-path factor / distance (+ 1/TTC when closing). Only the top item is
 * spoken, and only when it changes. A collision-range or closing obstacle becomes an urgent STOP.
 * Ported from the Android GuideRisk.
 */

export interface Obstacle {
  label: string;
  direction: Direction;
  metres: number;
  inPath: boolean;
  ttc: number | null;
  estimated: boolean;
  pan: number;
  score?: number;
}

const PAN: Record<Direction, number> = { left: -1, ahead: 0, right: 1, behind: 0 };

export function approaching(o: Obstacle) {
  return o.inPath && o.ttc !== null && Number.isFinite(o.ttc) && o.ttc > 0.01 && o.ttc <= 2.0;
}

export function riskScore(o: Obstacle, stopRange: number): number {
  const weight = OBSTACLE_WEIGHT[o.label] ?? 1;
  const collision = o.metres < 0.5 || (o.inPath && o.metres <= stopRange) || approaching(o);
  const closing = approaching(o) ? 1 / Math.max(0.2, o.ttc!) : 0;
  return (collision ? 100 : 0) + (weight * (o.inPath ? 1.7 : 1)) / o.metres + closing;
}

export class GuideRisk {
  private prevKey: string | null = null;
  private prevBand: number | null = null;
  /** The obstacle behind the last returned event (used for the directional beacon). */
  top: Obstacle | null = null;

  reset() { this.prevKey = null; this.prevBand = null; this.top = null; }

  prioritize(obstacles: Obstacle[], sensitivity: number, stopRange: number): FeedbackEvent | null {
    const limit = 2 + 2.5 * Math.min(1, Math.max(0, sensitivity));
    const valid = obstacles.filter(o => {
      if (!Number.isFinite(o.metres) || o.metres < .15) return false;
      if (o.metres < .5 || (o.inPath && o.metres <= stopRange) || (o.metres <= 8 && approaching(o))) return true;
      if (o.metres > limit) return false;
      // A distant pedestrian remains available to Describe. Keep walking
      // interruptions for the travel corridor or very close side clearance.
      if (o.label === 'person') return o.metres <= (o.inPath ? stopRange + 1.2 : 1.1);
      return true;
    });
    let top: Obstacle | null = null;
    for (const o of valid) if (!top || riskScore(o, stopRange) > riskScore(top, stopRange)) top = o;
    if (!top) { this.reset(); return null; }
    // Similar stationary risks may alternate order on every frame. Retain
    // the previous obstacle only while still seen and comparably urgent.
    // A newly closing or exceptionally near obstacle always wins.
    const previous=this.top;
    if(previous&&previous.label!==top.label&&top.metres>=.5&&!approaching(top)){
      const prior=valid.find(o=>o.label===previous.label && o.direction===previous.direction && o.inPath===previous.inPath);
      if(prior && riskScore(top,stopRange)-riskScore(prior,stopRange)<.16 &&
         prior.metres<=top.metres+.18)top=prior;
    }
    const chosen = top;

    const name = (top.score ?? 1) < .5 ? 'something' : nameOf(top.label);
    if (top.metres < 0.5 || (top.inPath && top.metres <= stopRange) || approaching(top)) {
      this.reset();
      this.top = chosen;
      const closing = approaching(top) && top.metres > stopRange;
      return {
        key: closing ? `closing-${top.direction}` : 'collision',
        priority: Priority.DANGER,
        message: closing ? `STOP, ${name} closing ${top.direction}` : `STOP, ${top.estimated && name!=='something' ? 'possible ' : ''}${name} ${top.direction}`,
        risk: 50 + riskScore(top, stopRange), haptic: 'stop', pan: PAN[top.direction]
      };
    }

    const key = `${top.label}-${top.direction}`;
    const same = this.prevKey === key;
    const band = same && this.prevBand !== null && Math.abs(top.metres - this.prevBand) < 0.36
      ? this.prevBand : Math.max(0.5, Math.round(top.metres * 2) / 2);
    this.prevBand = band;
    this.prevKey = key;
    this.top = chosen;
    const dist = band === 1 ? '1 metre' : `${band % 1 === 0 ? band.toFixed(0) : band} metres`;
    const haptic = hazardHaptic(top.direction, band);
    return {
      key: `obstacle-${key}${top.estimated ? '-est' : ''}`,
      priority: Priority.WARNING,
      message: `${name[0].toUpperCase()}${name.slice(1)}, ${top.direction}, ${top.estimated ? 'about ' : ''}${dist}`,
      risk: riskScore(top, stopRange), haptic, pan: PAN[top.direction]
    };
  }
}

/** Stop range grows with walking speed and the selected mobility aid (Android MobilityEnvelope). */
export function stopRangeFor(speedMps: number, wheelchair: boolean) {
  return Math.min(2, 0.75 + Math.min(2, Math.max(0, speedMps)) * 0.65 + (wheelchair ? 0.2 : 0));
}

/**
 * When the top hazard is ahead, suggest the side with no obstacle in range (Glide: only turn
 * towards a clear path). Unranged detections count as occupied, so the hint stays conservative.
 */
export function clearerSide(obstacles: Obstacle[], unrangedSides: Direction[], limit: number, topPan: number): 'left' | 'right' | null {
  const busy = (side: Direction) => unrangedSides.includes(side) || obstacles.some((o) => o.direction === side && o.metres <= limit + 1);
  const left = !busy('left');
  const right = !busy('right');
  if (left && right) return topPan > 0 ? 'left' : 'right';
  if (left) return 'left';
  if (right) return 'right';
  return null;
}
