import { afterEach, describe, expect, it } from 'vitest';
import { AIDS } from '../src/core/profile';
import { FeedbackEngine, Priority } from '../src/core/feedback';
import { distanceToRoute } from '../src/modules/routes/geo';
import { astar, buildGraph, parseOsm, parseWidth, unverified } from '../src/modules/routes/graph';
import { allPins, clearPins, exportPins, importPins, isConfirmed, isFresh, mergePin, Pin } from '../src/modules/routes/pins';
import { limitedVisibility, poorLight, reportWarning, usableFix } from '../src/modules/guide/warnings';
import { extractVisit, sampleReports, sampleSlip, visitRoute } from '../src/modules/trip/visit';
import { embed, search, tokens } from '../src/modules/scene/memory';

function road(way: Record<string, string> = {}, middle: Record<string, string> = {}) {
  const tags = (obj: Record<string, string>) => Object.entries(obj).map(([k,v]) => `<tag k="${k}" v="${v}"/>`).join('');
  return parseOsm(`<osm><node id="a" lat="0" lon="0"/><node id="b" lat="0" lon="0.001">${tags(middle)}</node>
    <node id="c" lat="0" lon="0.002"/><way id="w"><nd ref="a"/><nd ref="b"/><nd ref="c"/>
    <tag k="highway" v="footway"/>${tags(way)}</way></osm>`);
}

describe('R13 · synthetic routes have independent expected outcomes', () => {
  for (const aid of AIDS) {
    it(`${aid.title} respects barriers, clearance, steps, slope and both directions`, () => {
      const route = (way = {}, middle = {}, start = 'a', end = 'c') =>
        astar(buildGraph(road(way,middle), aid, [], aid.minWidthCm), start, end);
      expect(route()).not.toBeNull();
      for (const barrier of ['wall','fence']) {
        expect(route({}, { barrier })).toBeNull();
        expect(route({}, { barrier }, 'b', 'a')).toBeNull();
        expect(route({ barrier })).toBeNull();
      }
      expect(!!route({ step_count: '4' })).toBe(aid.stepsAllowed);
      expect(!!route({}, { highway: 'steps' })).toBe(aid.stepsAllowed);
      expect(route({}, { barrier: 'gate', width: `${aid.minWidthCm - 5} cm` })).toBeNull();
      expect(route({ width: `${aid.minWidthCm} cm` })).not.toBeNull();
      expect(route({ incline: '20%' })).toBeNull();
      expect(route({ incline: '-15°' })).toBeNull();
      expect(route({ 'oneway:foot': '-1' })).toBeNull();
      expect(route({ 'oneway:foot': '-1' }, {}, 'c', 'a')).not.toBeNull();
      expect(route({ 'oneway:foot': 'yes' }, {}, 'c','a')).toBeNull();
      expect(route({ 'oneway:foot': 'yes' })).not.toBeNull();
      expect(route({ 'foot:forward': 'no' })).toBeNull();
      expect(route({ 'foot:backward': 'no' }, {}, 'c','a')).toBeNull();
      expect(unverified(route()!)).toEqual(['width', 'slope']);
    });
  }

  it('normalizes clearances instead of treating numeric prefixes as metres', () => {
    expect(parseWidth('70 cm')).toBeCloseTo(.7);
    expect(parseWidth('850mm')).toBeCloseTo(.85);
    expect(parseWidth('.8 m')).toBeCloseTo(.8);
    expect(parseWidth('3 ft')).toBeCloseTo(.9144);
    expect(parseWidth('unknown')).toBeNull();
    expect(parseWidth('12 guavas')).toBeNull();
  });

  it('measures GPS drift against segments, including long edges and endpoints', () => {
    const path = [{lat:0,lon:0}, {lat:0,lon:.002}];
    expect(distanceToRoute({lat:0,lon:.001}, path)).toBeCloseTo(0);
    expect(distanceToRoute({lat:.0005,lon:.001}, path)).toBeGreaterThan(40);
    expect(distanceToRoute({lat:0,lon:.003}, path)).toBeGreaterThan(100);
  });
});

describe('R14 · report freshness, identity and privacy', () => {
  afterEach(clearPins);
  const report = (changes: Partial<Pin> = {}): Pin => ({
    id:'id', kind:'blocked', lat:0, lon:.0005, source:'guide',
    confirmations:['one','two'], created:Date.now(), lastConfirmed:Date.now(), ...changes
  });

  it('will not block an edge indefinitely or double count a witness', () => {
    const fresh = report();
    const stale = report({ lastConfirmed: Date.now()-365*86400e3 });
    const duplicate = report({ confirmations:['a','a'] });
    expect(isConfirmed(stale)).toBe(false);
    expect(isConfirmed(duplicate)).toBe(false);
    expect(isFresh(report({ lastConfirmed: Date.now()+10_000 }))).toBe(false);
    const route = (p: Pin) => astar(buildGraph(road(), AIDS[0], [p]), 'a','c');
    expect(route(stale)).not.toBeNull();
    expect(route(duplicate)).not.toBeNull();
    expect(route(fresh)).toBeNull();
  });
  it('expires individual confirmations when earlier witnesses become stale', () => {
    const earlier = Date.now()-29*86400e3;
    const older = report({ lastConfirmed: earlier, confirmations:['a'] });
    const both = mergePin([older], report({ confirmations:['b'] }))[0];
    expect(isConfirmed(both)).toBe(true);
    expect(isConfirmed(both, Date.now()+2*86400e3)).toBe(false);
  });
  it('exports only type, coarse place and day. Imports cannot forge consensus', () => {
    const json = exportPins([report({ lat: 12.12345678, lon: 77.2345678 })]);
    expect(JSON.parse(json).pins[0]).toEqual({ kind:'blocked', lat:12.1235, lon:77.2346, day:new Date().toISOString().slice(0,10) });
    expect(importPins(json)).toBe(1);
    expect(importPins(json)).toBe(0);
    const legacy = JSON.stringify({format:'guide-hazards-v1', pins:[report(), report({ kind:'toString' as Pin['kind'] }), null]});
    expect(importPins(legacy)).toBe(1);
    expect(allPins().some(pin => isConfirmed(pin))).toBe(false);
  });
  it('two practice reports reroute each aid by 80 m without touching the real map', () => {
    const pins = sampleReports();
    expect(isConfirmed(pins[0])).toBe(true);
    for (const aid of AIDS) {
      expect(visitRoute(aid, [], 80)).toEqual({ detour:false, metres:120, extra:0 });
      expect(visitRoute(aid, pins, 80)).toEqual({ detour:true, metres:200, extra:80 });
      expect(visitRoute(aid, pins, 210)).toBeNull();
    }
    expect(allPins()).toEqual([]);
  });
});

describe('R15 · one warning across map and camera', () => {
  it('prioritizes immediate camera danger, returns to the report, clears it on location loss', () => {
    const engine = new FeedbackEngine([]);
    const map = reportWarning(sampleReports()[0], 12)!;
    expect(map.message).toContain('Kerb');
    engine.replace('map', [map]);
    engine.replace('camera', [limitedVisibility]);
    expect(engine.current).toEqual(map);
    engine.replace('camera', [{ key:'collision', priority:Priority.DANGER, risk:100, haptic:'stop', message:'STOP' }]);
    expect(engine.current?.message).toBe('STOP');
    engine.clear('camera');
    expect(engine.current).toEqual(map);
    engine.clear('map');
    expect(engine.current).toBeNull();
  });
  it('rejects stale GPS and recognizes limited visibility', () => {
    const now = Date.now();
    const fix = { lat:0, lon:0, at:now, speed:null, heading:null, accuracy:2 };
    expect(usableFix(fix, now)).toBe(true);
    expect(usableFix(fix, now+16_000)).toBe(false);
    expect(usableFix(null)).toBe(false);
    expect(usableFix({ ...fix, accuracy:80 })).toBe(false);
    expect(poorLight(new Uint8ClampedArray(32))).toBe(true);
    expect(poorLight(new Uint8ClampedArray(32).fill(140))).toBe(false);
  });
});

describe('R16 and R17 · appointment review and recall', () => {
  it('keeps unreadable details missing and detects a sample appointment', () => {
    expect(extractVisit(sampleSlip)).toEqual({ place:'Lotus Clinic', day:'Tuesday', time:'10:30 am' });
    expect(extractVisit('Tuesday 11:20 am')).toEqual({ place:'', day:'Tuesday', time:'11:20 am' });
    expect(extractVisit('???')).toEqual({place:'', day:'', time:''});
    expect(extractVisit('कमल अस्पताल').place).toBe('कमल अस्पताल');
  });
  it('retains Devanagari combining marks for bilingual memory retrieval', () => {
    expect(tokens('मेरी चाबी कहाँ है')).toEqual(['keys']);
    const notes = ['चाबी', 'दवा'].map((note,i) => ({ id:String(i), note, objects:[], place:'', at:Date.now(), vector:embed(note) }));
    expect(search('medicine', notes)[0].m.note).toBe('दवा');
    expect(search('keys', notes)[0].m.note).toBe('चाबी');
  });
});
