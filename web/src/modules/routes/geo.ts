export interface LatLon { lat: number; lon: number }

const R = 6371008.8;
const rad = (d: number) => (d * Math.PI) / 180;

export function haversine(a: LatLon, b: LatLon): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Initial bearing in degrees clockwise from north. */
export function bearing(a: LatLon, b: LatLon): number {
  const y = Math.sin(rad(b.lon - a.lon)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lon - a.lon));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/** Distance from point p to segment ab in metres (local equirectangular approximation). */
export function pointSegment(p: LatLon, a: LatLon, b: LatLon): { d: number; t: number } {
  const k = Math.cos(rad(p.lat));
  const ax = (a.lon - p.lon) * k, ay = a.lat - p.lat;
  const bx = (b.lon - p.lon) * k, by = b.lat - p.lat;
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
  const x = ax + t * dx, y = ay + t * dy;
  return { d: Math.sqrt(x * x + y * y) * (Math.PI / 180) * R, t };
}

export function turnWord(delta: number): string {
  const d = ((delta + 540) % 360) - 180;
  if (Math.abs(d) < 30) return 'continue straight';
  if (Math.abs(d) > 170) return 'turn back';
  if (d > 0) return d > 115 ? 'turn sharp right' : d < 55 ? 'bear right' : 'turn right';
  return d < -115 ? 'turn sharp left' : d > -55 ? 'bear left' : 'turn left';
}

export function distanceToRoute(point: LatLon, path: LatLon[]): number {
  if (!path.length) return Infinity;
  let nearest = haversine(point, path[0]);
  for (let i = 1; i < path.length; i++) nearest = Math.min(nearest, pointSegment(point, path[i - 1], path[i]).d);
  return nearest;
}

export function clockFromHeading(heading: number, target: number): string {
  const rel = ((target - heading + 360) % 360);
  const c = Math.round(rel / 30) % 12;
  return `${c === 0 ? 12 : c} o'clock`;
}
