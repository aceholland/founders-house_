import { useSyncExternalStore } from 'react';
import { haversine, LatLon } from './geo';

/*
 * Shared hazard map (section 9.4 M2, the collaborative feature). Wheelchair motion sensing and
 * the Guide camera both create candidate pins. Pins merge when they describe the same place,
 * gain confidence with independent confirmations, and fade with age:
 *   confidence = (1 - exp(-n / k)) * exp(-age / tau)
 * Only hazard type and coarse location are exported (privacy, M2 step 5).
 */

export type PinKind = 'kerb' | 'step' | 'bump' | 'rough' | 'steep' | 'blocked' | 'obstacle';
export type PinSource = 'wheelchair' | 'guide' | 'manual';

export interface Pin extends LatLon {
  id: string;
  kind: PinKind;
  created: number;
  lastConfirmed: number;
  confirmations: string[]; // anonymous install ids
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

export function confidence(pin: Pin, now = Date.now()): number {
  const n = pin.confirmations.length;
  return (1 - Math.exp(-n / K)) * Math.exp(-Math.max(0, now - pin.lastConfirmed) / TAU_MS);
}
export function isConfirmed(pin: Pin) { return pin.confirmations.length >= CONFIRMED_AT; }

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
  try { return JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { return []; }
}
let pins: Pin[] = load();
const listeners = new Set<() => void>();
function save() {
  const now = Date.now();
  pins = pins.filter((p) => confidence(p, now) > 0.05); // old reports fade away
  try { localStorage.setItem(KEY, JSON.stringify(pins)); } catch { /* ignore */ }
  listeners.forEach((l) => l());
}

export function usePins(): Pin[] {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => pins);
}
export function allPins() { return pins; }

/** Adds a report, merging it into an existing pin of the same kind nearby. */
export function mergePin(list: Pin[], report: Omit<Pin, 'id'> & { id?: string }): Pin[] {
  const near = list.find((p) => p.kind === report.kind && haversine(p, report) <= MERGE_METRES);
  if (near) {
    const confirmations = Array.from(new Set([...near.confirmations, ...report.confirmations]));
    const merged: Pin = { ...near, confirmations, lastConfirmed: Math.max(near.lastConfirmed, report.lastConfirmed) };
    return list.map((p) => (p === near ? merged : p));
  }
  return [...list, { ...report, id: report.id ?? Math.random().toString(36).slice(2, 10) }];
}

export function addPin(kind: PinKind, at: LatLon, source: PinSource) {
  const now = Date.now();
  pins = mergePin(pins, { kind, lat: at.lat, lon: at.lon, created: now, lastConfirmed: now, confirmations: [deviceId()], source });
  save();
}

export function confirmPin(id: string) {
  pins = pins.map((p) => (p.id === id ? { ...p, confirmations: Array.from(new Set([...p.confirmations, deviceId()])), lastConfirmed: Date.now() } : p));
  save();
}

export function removePin(id: string) { pins = pins.filter((p) => p.id !== id); save(); }
export function clearPins() { pins = []; save(); }

export function exportPins(): string {
  const round = (v: number) => Math.round(v * 1e4) / 1e4; // about 11 m: coarse location only
  return JSON.stringify({
    format: 'guide-hazards-v1',
    exported: new Date().toISOString(),
    pins: pins.map((p) => ({ kind: p.kind, lat: round(p.lat), lon: round(p.lon), created: p.created, lastConfirmed: p.lastConfirmed, confirmations: p.confirmations, source: p.source }))
  }, null, 1);
}

export function importPins(json: string): number {
  const data = JSON.parse(json);
  if (data?.format !== 'guide-hazards-v1' || !Array.isArray(data.pins)) throw new Error('This file is not a Guide hazard export.');
  let added = 0;
  for (const raw of data.pins) {
    if (!(raw.kind in PIN_LABEL) || !Number.isFinite(raw.lat) || !Number.isFinite(raw.lon)) continue;
    const before = pins.length;
    pins = mergePin(pins, {
      kind: raw.kind, lat: raw.lat, lon: raw.lon, created: Number(raw.created) || Date.now(),
      lastConfirmed: Number(raw.lastConfirmed) || Date.now(), confirmations: (raw.confirmations ?? []).map(String).slice(0, 50),
      source: raw.source === 'wheelchair' || raw.source === 'guide' ? raw.source : 'manual'
    });
    added += pins.length > before ? 1 : 0;
  }
  save();
  return added;
}

/** Pins within `radius` metres, nearest first (used by Guide to pre-warn blind users). */
export function pinsNear(at: LatLon, radius: number): { pin: Pin; metres: number }[] {
  return pins.map((pin) => ({ pin, metres: haversine(at, pin) }))
    .filter((x) => x.metres <= radius)
    .sort((a, b) => a.metres - b.metres);
}
