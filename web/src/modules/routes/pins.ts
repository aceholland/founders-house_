import { useEffect, useSyncExternalStore } from 'react';
import { haversine, LatLon } from './geo';

/*
 * Shared hazard map (section 9.4 M2, the collaborative feature). Wheelchair motion sensing and
 * the Guide camera both create candidate pins. Pins merge when they describe the same place,
 * gain confidence with independent confirmations, and fade with age:
 *   confidence = (1 - exp(-n / k)) * exp(-age / tau)
 * Only hazard type, coarse location and UTC observation day leave the device.
 */

export type PinKind = 'kerb' | 'step' | 'bump' | 'rough' | 'steep' | 'blocked' | 'obstacle';
export type PinSource = 'wheelchair' | 'guide' | 'manual';

export interface Pin extends LatLon {
  id: string;
  kind: PinKind;
  created: number;
  lastConfirmed: number;
  confirmations: string[]; // local only
  observedAt?: Record<string, number>;
  source: PinSource;
}

export const PIN_LABEL: Record<PinKind, string> = {
  kerb: 'Kerb without ramp', step: 'Step', bump: 'Bump', rough: 'Rough surface', steep: 'Steep slope',
  blocked: 'Blocked path', obstacle: 'Obstacle'
};

const K = 1.5;
const TAU_MS = 30 * 24 * 3600 * 1000;
const MERGE_METRES = 12;
export const CONFIRMED_AT = 2;

function witnesses(pin: Pin, now: number): string[] {
  if (!Array.isArray(pin.confirmations)) return [];
  return Array.from(new Set(pin.confirmations)).filter(id => {
    if (typeof id !== 'string' || !/^[a-z0-9_-]{1,64}$/i.test(id)) return false;
    const t = pin.observedAt?.[id] ?? pin.lastConfirmed;
    return Number.isFinite(t) && t <= now && now - t < TAU_MS;
  });
}

export function isFresh(pin: Pin, now = Date.now()): boolean {
  return !!pin && Object.prototype.hasOwnProperty.call(PIN_LABEL, pin.kind)
    && Number.isFinite(pin.lat) && Math.abs(pin.lat) <= 90 && Number.isFinite(pin.lon) && Math.abs(pin.lon) <= 180
    && Number.isFinite(pin.lastConfirmed) && pin.lastConfirmed <= now && now - pin.lastConfirmed < TAU_MS
    && witnesses(pin, now).length > 0;
}

export function confidence(pin: Pin, now = Date.now()): number {
  if (!isFresh(pin, now)) return 0;
  const n = witnesses(pin, now).length;
  return (1 - Math.exp(-n / K)) * Math.exp(-Math.max(0, now - pin.lastConfirmed) / TAU_MS);
}
export function isConfirmed(pin: Pin, now = Date.now()) {
  // A file, including a reimport of our own report, is never an independent witness.
  return isFresh(pin, now) && witnesses(pin, now).filter(w => w !== 'file').length >= CONFIRMED_AT;
}

const KEY = 'guide.pins.v1';
const DEVICE_KEY = 'guide.device.v1';

export function deviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id) { id = Math.random().toString(36).slice(2, 10); localStorage.setItem(DEVICE_KEY, id); }
    return id;
  } catch { return 'local'; }
}

function load(): Pin[] {
  try {
    const saved: Pin[] = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return saved.filter(p => isFresh(p)).map(p => ({ ...p, confirmations: witnesses(p, Date.now()) }));
  } catch { return []; }
}
let pins: Pin[] = load();
const listeners = new Set<() => void>();
function save() {
  const now = Date.now();
  pins = pins.filter(p => isFresh(p, now));
  try { localStorage.setItem(KEY, JSON.stringify(pins)); } catch { /* ignore */ }
  listeners.forEach((l) => l());
}

export function usePins(): Pin[] {
  useEffect(() => {
    const id = setInterval(() => {
      const now = Date.now();
      if (pins.some(p => witnesses(p, now).length !== p.confirmations.length)) {
        pins = pins.map(pin => ({ ...pin, confirmations: witnesses(pin, now) }));
        save();
      }
    }, 60_000);
    return () => clearInterval(id);
  }, []);
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => pins);
}
export function allPins() { return pins.filter(p => isFresh(p)); }

/** Adds a report, merging it into an existing pin of the same kind nearby. */
export function mergePin(list: Pin[], report: Omit<Pin, 'id'> & { id?: string }): Pin[] {
  const now = Date.now();
  const incoming = { ...report, id: report.id ?? Math.random().toString(36).slice(2, 10) };
  if (!isFresh(incoming, now)) return list;
  list = list.filter(p => isFresh(p, now));
  const near = list.find((p) => p.kind === report.kind && haversine(p, report) <= MERGE_METRES);
  const observedAt: Record<string, number> = Object.create(null);
  for (const p of near ? [near, incoming] : [incoming]) {
    for (const id of witnesses(p, now)) observedAt[id] = Math.max(observedAt[id] ?? 0, p.observedAt?.[id] ?? p.lastConfirmed);
  }
  const confirmations = Object.keys(observedAt);
  if (near) {
    const merged: Pin = { ...near, confirmations, observedAt, lastConfirmed: Math.max(near.lastConfirmed, report.lastConfirmed) };
    return list.map((p) => (p === near ? merged : p));
  }
  return [...list, { ...incoming, confirmations, observedAt }];
}

export function addPin(kind: PinKind, at: LatLon, source: PinSource) {
  const now = Date.now();
  pins = mergePin(pins, { kind, lat: at.lat, lon: at.lon, created: now, lastConfirmed: now, confirmations: [deviceId()], source });
  save();
}

export function confirmPin(id: string) {
  const p = pins.find(p => p.id === id);
  if (p) pins = mergePin(pins, { ...p, confirmations: [deviceId()], observedAt: undefined, lastConfirmed: Date.now() });
  save();
}

export function removePin(id: string) { pins = pins.filter((p) => p.id !== id); save(); }
export function clearPins() { pins = []; save(); }

export function exportPins(list = pins): string {
  const round = (v: number) => Math.round(v * 1e4) / 1e4; // about 11 m: coarse location only
  return JSON.stringify({
    format: 'riri-hazards-v2',
    pins: list.filter(p => isFresh(p)).map(p => ({
      kind: p.kind, lat: round(p.lat), lon: round(p.lon), day: new Date(p.lastConfirmed).toISOString().slice(0, 10)
    }))
  }, null, 1);
}

export function importPins(json: string): number {
  const data = JSON.parse(json);
  if (!['guide-hazards-v1', 'riri-hazards-v2'].includes(data?.format) || !Array.isArray(data.pins)) throw new Error('Choose a Riri or Guide hazard export.');
  if (data.pins.length > 500) throw new Error('Import up to 500 reports at once.');
  let added = 0;
  for (const raw of data.pins) {
    if (!raw || typeof raw.kind !== 'string' || !Object.prototype.hasOwnProperty.call(PIN_LABEL, raw.kind)) continue;
    const at = data.format === 'guide-hazards-v1' ? raw.lastConfirmed
      : /^\d{4}-\d{2}-\d{2}$/.test(raw.day) ? Date.parse(raw.day + 'T00:00:00Z') : NaN;
    const before = pins.length;
    pins = mergePin(pins, {
      kind: raw.kind, lat: raw.lat, lon: raw.lon, created: at, lastConfirmed: at,
      confirmations: ['file'], source: 'manual'
    });
    added += pins.length > before ? 1 : 0;
  }
  save();
  return added;
}

/** Pins within `radius` metres, nearest first (used by Guide to pre-warn blind users). */
export function pinsNear(at: LatLon, radius: number): { pin: Pin; metres: number }[] {
  return allPins().map((pin) => ({ pin, metres: haversine(at, pin) }))
    .filter((x) => x.metres <= radius)
    .sort((a, b) => a.metres - b.metres);
}
