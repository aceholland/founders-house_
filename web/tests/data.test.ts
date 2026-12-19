import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AIDS } from '../src/core/profile';
import { astar, buildGraph, parseOsm, reachable, routeSteps } from '../src/modules/routes/graph';
import { confidence, mergePin, Pin } from '../src/modules/routes/pins';
import { assembleFeatures, baseFeatures, COUNT, MotionWindows, surfaceSuggestion } from '../src/modules/routes/surface';
import { decodeReferenceTemplates, matchVocabulary, referenceClipDistance } from '../src/modules/sign/signs';
import { matchCustom, SoundAlerts } from '../src/modules/sound/alerts';
import { Priority } from '../src/core/feedback';

const pub = resolve(__dirname, '../public');
const osm = parseOsm(readFileSync(resolve(pub, 'maps/cubbon_park.osm'), 'utf8'));
const foot = AIDS.find((a) => a.id === 'foot')!;
const chair = AIDS.find((a) => a.id === 'manual')!;

/** Deterministic pseudo-random numbers for repeatable trips. */
function rng(seed: number) { return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32); }

describe('accessible routing on the bundled Bengaluru map', () => {
  it('parses the OpenStreetMap extract', () => {
    expect(osm.nodes.size).toBeGreaterThan(500);
    expect(osm.ways.length).toBeGreaterThan(100);
  });

  it('300 random trips agree with an independent flood fill (curbcut test), for walking and wheelchair', () => {
    for (const aid of [foot, chair]) {
      const g = buildGraph(osm, aid);
      const ids = [...g.adj.keys()];
      const rand = rng(42);
      let agree = 0;
      for (let i = 0; i < 300; i++) {
        const a = ids[Math.floor(rand() * ids.length)], b = ids[Math.floor(rand() * ids.length)];
        const r = astar(g, a, b);
        if (!!r === reachable(g, a).has(b)) agree++;
        if (r) {
          expect(r.edges.every((e) => Number.isFinite(e.cost))).toBe(true);
          expect(r.length).toBeGreaterThanOrEqual(0);
        }
      }
      expect(agree).toBe(300);
    }
  });

  it('never routes a wheelchair over steps or raised kerbs', () => {
    const g = buildGraph(osm, chair);
    expect(g.edges.some((e) => e.way.tags.highway === 'steps' && Number.isFinite(e.cost))).toBe(false);
    const raised = [...osm.nodes.values()].filter((n) => n.tags.kerb === 'raised').map((n) => n.id);
    expect(g.edges.some((e) => raised.includes(e.to) && Number.isFinite(e.cost))).toBe(false);
  });

  it('a confirmed blocked-path pin removes an edge; a single report only raises its cost', () => {
    const g0 = buildGraph(osm, foot);
    const ids = [...g0.adj.keys()];
    const rand = rng(7);
    let route = null;
    while (!route || route.edges.length < 6) route = astar(g0, ids[Math.floor(rand() * ids.length)], ids[Math.floor(rand() * ids.length)]);
    const mid = route.edges[Math.floor(route.edges.length / 2)];
    const a = g0.nodes.get(mid.from)!, b = g0.nodes.get(mid.to)!;
    const at = { lat: (a.lat + b.lat) / 2, lon: (a.lon + b.lon) / 2 };
    const now = Date.now();
    const candidate: Pin = { id: 'p', kind: 'blocked', ...at, created: now, lastConfirmed: now, confirmations: ['phone-a'], source: 'wheelchair' };
    const confirmed: Pin = { ...candidate, confirmations: ['phone-a', 'phone-b'] };
    const start = route.nodes[0], end = route.nodes[route.nodes.length - 1];
    const g1 = buildGraph(osm, foot, [candidate]);
    const g2 = buildGraph(osm, foot, [confirmed]);
    const r1 = astar(g1, start, end);
    const r2 = astar(g2, start, end);
    const uses = (r: typeof route) => !!r && r.edges.some((e) => (e.from === mid.from && e.to === mid.to));
    expect(g1.edges.find((e) => e.from === mid.from && e.to === mid.to)!.cost).toBeGreaterThan(mid.cost);
    expect(uses(r2)).toBe(false);
    expect(r1).not.toBeNull();
  });

  it('produces turn-by-turn steps', () => {
    const g = buildGraph(osm, foot);
    const ids = [...g.adj.keys()];
    const rand = rng(3);
    let r = null;
    while (!r || r.edges.length < 8) r = astar(g, ids[Math.floor(rand() * ids.length)], ids[Math.floor(rand() * ids.length)]);
    const steps = routeSteps(g, r);
    expect(steps.length).toBeGreaterThan(0);
    expect(steps[0].text.startsWith('Start on')).toBe(true);
    expect(Math.round(steps.reduce((s, x) => s + x.metres, 0))).toBe(Math.round(r.length));
  });
});

describe('shared hazard pins', () => {
  it('merges reports from two phones and gains confidence; old reports fade', () => {
    const now = Date.now();
    const base = { kind: 'bump' as const, lat: 12.97, lon: 77.59, created: now, lastConfirmed: now, source: 'wheelchair' as const };
    let list = mergePin([], { ...base, confirmations: ['a'] });
    list = mergePin(list, { ...base, lat: 12.97005, confirmations: ['b'] });
    expect(list.length).toBe(1);
    expect(list[0].confirmations).toEqual(['a', 'b']);
    expect(confidence(list[0], now)).toBeGreaterThan(confidence({ ...list[0], confirmations: ['a'] }, now));
    expect(confidence(list[0], now + 120 * 86400e3)).toBeLessThan(0.05);
    list = mergePin(list, { ...base, lat: 12.98, confirmations: ['c'] });
    expect(list.length).toBe(2);
  });
});

describe('ISL reference sign templates (GSR1)', () => {
  const buf = readFileSync(resolve(pub, 'signs/reference_templates.bin'));
  const refs = decodeReferenceTemplates(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  const manifest = JSON.parse(readFileSync(resolve(pub, 'signs/reference_templates_manifest.json'), 'utf8'));

  it('decodes every label listed in the manifest', () => {
    const expected = new Set(manifest.entries.filter((e: any) => e.template_count > 0).map((e: any) => e.label.toLowerCase()));
    expect(new Set(refs.map((r) => r.label.toLowerCase()))).toEqual(expected);
    expect(refs.reduce((s, r) => s + r.examples.length, 0)).toBe(30);
  });

  it('each reference recording is recognised as its own label', () => {
    let correct = 0;
    for (const r of refs) for (const ex of r.examples) {
      const m = matchVocabulary(ex, [], refs);
      if (m?.label === r.label) correct++;
    }
    expect(correct).toBe(30);
  });

  it('declines a sign whose label is withheld (reject rule)', () => {
    let declined = 0;
    for (const r of refs) {
      const others = refs.filter((x) => x !== r);
      const m = matchVocabulary(r.examples[0], [], others);
      if (!m) declined++;
    }
    expect(declined).toBeGreaterThanOrEqual(25);
  });

  it('distance is zero to itself', () => {
    expect(referenceClipDistance(refs[0].examples[0], refs[0].examples[0])).toBeCloseTo(0, 6);
  });
});

describe('sound alerts', () => {
  it('needs two consecutive windows for a road sound and rejects wind', () => {
    const s = new SoundAlerts();
    expect(s.classify({ 'Vehicle horn, car horn, honking': 0.85 }, 0.5, 0)).toEqual([]);
    const e = s.classify({ 'Vehicle horn, car horn, honking': 0.85 }, 0.5, 500);
    expect(e[0]).toMatchObject({ key: 'horn', priority: Priority.DANGER });
    const w = new SoundAlerts();
    w.classify({ Siren: 0.85, Wind: 0.8 }, 0.5, 0);
    expect(w.classify({ Siren: 0.85, Wind: 0.8 }, 0.5, 500)).toEqual([]);
  });
  it('home sounds alert on one window and expire after 2.2 s', () => {
    const s = new SoundAlerts();
    expect(s.classify({ Doorbell: 0.6 }, 0.5, 0)[0].key).toBe('doorbell');
    expect(s.classify({}, 0.5, 2000)[0]?.key).toBe('doorbell');
    expect(s.classify({}, 0.5, 2300)).toEqual([]);
  });
  it('road mode ignores home sounds', () => {
    const s = new SoundAlerts();
    expect(s.classify({ Doorbell: 0.9 }, 0.5, 0, 'road')).toEqual([]);
  });
  it('matches a custom sound from its examples', () => {
    const v = (i: number) => Array.from({ length: 521 }, (_, k) => (k === i ? 0.9 : k === i + 1 ? 0.3 : 0.01));
    const sounds = [{ id: '1', name: 'Pressure cooker', examples: [v(100), v(100), v(100)] }];
    expect(matchCustom(v(100), sounds)?.sound.name).toBe('Pressure cooker');
    expect(matchCustom(v(300), sounds)).toBeNull();
  });
});

describe('wheelchair surface features (Curbcut port)', () => {
  const smooth = (t: number) => ({ ax: 0.05 * Math.sin(t), ay: 0.03, az: 9.81 + 0.02 * Math.sin(3 * t), gx: 0.01, gy: 0, gz: 0 });
  it('builds the 36-value model input from two-second windows', () => {
    const samples = Array.from({ length: COUNT }, (_, i) => smooth(i / 10));
    const base = baseFeatures(samples);
    expect(base.length).toBe(21);
    expect(base.every(Number.isFinite)).toBe(true);
    const f = assembleFeatures(base, [base, base, base], base);
    expect(f.length).toBe(36);
  });
  it('resamples irregular events to 50 Hz windows', () => {
    const windows: number[] = [];
    const mw = new MotionWindows(() => undefined, (t) => windows.push(t));
    for (let t = 0; t <= 4100; t += 16) mw.add(t, smooth(t / 100));
    expect(windows.length).toBe(2);
  });
  it('accepts only confident, separated suggestions with real vibration', () => {
    expect(surfaceSuggestion([0.05, 0.9, 0.05], 0.5)).toBe('rough');
    expect(surfaceSuggestion([0.1, 0.1, 0.8], 0.5)).toBe('bump');
    expect(surfaceSuggestion([0.9, 0.05, 0.05], 0.5)).toBeNull();
    expect(surfaceSuggestion([0.05, 0.9, 0.05], 0.05)).toBeNull();
    expect(surfaceSuggestion([0.1, 0.5, 0.4], 0.5)).toBeNull();
  });
});
