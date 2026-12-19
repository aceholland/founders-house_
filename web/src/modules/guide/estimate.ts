/*
 * Camera geometry for a single phone camera (sections 2.2 and 9.2 V1/V2).
 *
 * Two independent metric estimates are combined:
 *  1. Ground contact: with the camera height h and the downward tilt from the motion sensors,
 *     the bottom edge of an object at image row y lies on the floor at Z = h / tan(pitch + atan((y - cy) / f)).
 *  2. Known size: Z = f * H / h_px for classes with a typical real height H.
 * Bearing uses bearing = atan2(x - cx, f). Everything is an estimate and is labelled as such.
 */

export interface Box { label: string; score: number; x: number; y: number; w: number; h: number } // pixels

/** Typical real heights in metres for COCO classes the guide cares about. */
export const KNOWN_HEIGHT: Record<string, number> = {
  person: 1.65, bicycle: 1.05, car: 1.5, motorcycle: 1.15, bus: 3.1, truck: 3.0, train: 3.8,
  'traffic light': 0.9, 'fire hydrant': 0.75, 'stop sign': 0.75, 'parking meter': 1.3, bench: 0.85,
  dog: 0.55, cat: 0.3, horse: 1.6, cow: 1.4, sheep: 0.9, elephant: 2.8, chair: 0.9, couch: 0.85,
  'potted plant': 0.6, bed: 0.6, 'dining table': 0.75, toilet: 0.75, tv: 0.6, refrigerator: 1.75,
  suitcase: 0.65, umbrella: 1.0, backpack: 0.5, sink: 0.25, oven: 0.85, laptop: 0.25, bottle: 0.25,
  cup: 0.1, 'cell phone': 0.15, book: 0.24, clock: 0.3, vase: 0.3, 'sports ball': 0.22, skateboard: 0.12
};

/** Objects the walking guide treats as obstacles, with a class weight for the risk score (math 6). */
export const OBSTACLE_WEIGHT: Record<string, number> = {
  car: 1.8, bus: 2.0, truck: 2.0, motorcycle: 1.9, bicycle: 1.6, train: 2.0,
  person: 1.2, dog: 1.4, cow: 1.5, horse: 1.5, sheep: 1.2, elephant: 1.8, cat: 0.8,
  chair: 1.0, bench: 1.0, couch: 1.0, 'dining table': 1.0, bed: 0.9, 'potted plant': 0.9, toilet: 0.8,
  'fire hydrant': 1.1, 'parking meter': 1.1, 'stop sign': 1.0, 'traffic light': 0.9, suitcase: 0.9,
  umbrella: 0.8, refrigerator: 0.9, tv: 0.6
};

export const DISPLAY_NAME: Record<string, string> = {
  'dining table': 'table', 'potted plant': 'plant', 'cell phone': 'phone', tv: 'screen', 'sports ball': 'ball'
};
export function nameOf(label: string) { return DISPLAY_NAME[label] ?? label; }

export interface CameraModel {
  width: number;
  height: number;
  focal: number; // pixels
  pitchDownRad: number | null; // null when no motion sensor reading
  cameraHeight: number; // metres above the floor
}

/** Default focal length: a typical phone main camera covers ~66 degrees across its long side. */
export function defaultFocal(width: number, height: number, scale = 1): number {
  return (Math.max(width, height) / 2 / Math.tan((66 * Math.PI) / 360)) * scale;
}

export type Direction = 'left' | 'ahead' | 'right';

export interface Observation {
  label: string;
  score: number;
  metres: number | null;
  method: 'ground+size' | 'ground' | 'size' | 'none';
  bearingRad: number;
  direction: Direction;
  clock: number;
  inPath: boolean;
  pan: number;
  box: Box;
}

export function bearingOf(box: Box, cam: CameraModel) {
  return Math.atan2(box.x + box.w / 2 - cam.width / 2, cam.focal);
}

export function directionOf(bearingRad: number): Direction {
  const deg = (bearingRad * 180) / Math.PI;
  return deg < -11 ? 'left' : deg > 11 ? 'right' : 'ahead';
}

export function clockOf(bearingRad: number): number {
  const c = Math.round(12 + (bearingRad * 180) / Math.PI / 30);
  return c > 12 ? c - 12 : c;
}

export function groundDistance(bottomY: number, cam: CameraModel): number | null {
  if (cam.pitchDownRad === null) return null;
  if (bottomY >= cam.height * 0.985) return null; // the contact point is outside the frame
  const angle = cam.pitchDownRad + Math.atan((bottomY - cam.height / 2) / cam.focal);
  if (angle < (2.5 * Math.PI) / 180) return null; // at or above the horizon
  return cam.cameraHeight / Math.tan(angle);
}

export function sizeDistance(box: Box, cam: CameraModel): { metres: number; clipped: boolean } | null {
  const H = KNOWN_HEIGHT[box.label];
  if (!H || box.h < 8) return null;
  const clipped = box.y <= 2 || box.y + box.h >= cam.height - 2;
  return { metres: (cam.focal * H) / box.h, clipped };
}

export function observe(box: Box, cam: CameraModel, clearanceWidth: number): Observation {
  const bearing = bearingOf(box, cam);
  const g = groundDistance(box.y + box.h, cam);
  const s = sizeDistance(box, cam);
  let metres: number | null = null;
  let method: Observation['method'] = 'none';
  if (g !== null && s && !s.clipped) {
    // Two estimates: average when they agree, otherwise trust the nearer one (safer).
    const ratio = Math.max(g, s.metres) / Math.min(g, s.metres);
    metres = ratio < 1.6 ? (g + s.metres) / 2 : Math.min(g, s.metres);
    method = 'ground+size';
  } else if (g !== null) { metres = g; method = 'ground'; }
  else if (s) { metres = s.clipped ? s.metres * 0.75 : s.metres; method = 'size'; }
  if (metres !== null) metres = Math.max(0.2, Math.min(30, metres));

  // Swept-corridor check: does the object overlap the user's path width at its distance?
  let inPath = false;
  if (metres !== null) {
    const leftX = (box.x - cam.width / 2) / cam.focal * metres;
    const rightX = (box.x + box.w - cam.width / 2) / cam.focal * metres;
    const half = clearanceWidth / 2;
    inPath = rightX > -half && leftX < half;
  } else {
    const cx = box.x + box.w / 2;
    inPath = Math.abs(cx - cam.width / 2) < cam.width * 0.2;
  }
  const direction = inPath && Math.abs(bearing) < 0.35 ? 'ahead' : directionOf(bearing);
  return {
    label: box.label, score: box.score, metres, method, bearingRad: bearing, direction,
    clock: clockOf(bearing), inPath, pan: Math.max(-1, Math.min(1, bearing / 0.6)), box
  };
}

export function metresText(m: number): string {
  if (m < 1) return `${Math.round(m * 10) / 10} metres`;
  const band = Math.max(0.5, Math.round(m * 2) / 2);
  return band === 1 ? '1 metre' : `${band % 1 === 0 ? band.toFixed(0) : band} metres`;
}

/** "chair, 2 o'clock, 1.5 metres" or "chair, right, 1.5 metres". */
export function describeObservation(o: Observation, useClock: boolean): string {
  const where = useClock ? `${o.clock} o'clock` : o.direction;
  const dist = o.metres === null ? 'distance unknown' : `${o.method === 'size' ? 'about ' : ''}${metresText(o.metres)}`;
  return `${nameOf(o.label)}, ${where}, ${dist}`;
}

/** Downward tilt of the phone's camera from DeviceOrientation beta (portrait, upright = 90°). */
export function pitchFromBeta(beta: number | null): number | null {
  if (beta === null || !Number.isFinite(beta)) return null;
  const downDeg = 90 - beta;
  if (downDeg < -30 || downDeg > 80) return null;
  return (downDeg * Math.PI) / 180;
}
