import { describe, expect, it } from 'vitest';
import { AIDS } from '../src/core/profile';
import { astar, buildGraph, entranceCheck, OsmData, OsmNode, surfaceReview } from '../src/modules/routes/graph';
import { routeGuidance } from '../src/modules/routes/steer';
import { surfaceLocation } from '../src/modules/routes/surfaceSensor';
import { surfaceSuggestion } from '../src/modules/routes/surface';

const chair = AIDS.find(a => a.id === 'manual')!;
const foot = AIDS.find(a => a.id === 'foot')!;
const node = (id: string, lon: number, tags: Record<string,string> = {}, lat = 0): OsmNode => ({ id, tags, lat, lon });

function paths(tags: Record<string,string>, surface = 'gravel'): OsmData {
  const a = node('a', 0), b = node('b', .001, tags), c = node('c', .0005, {}, .001);
  return {
    nodes: new Map([a,b,c].map(p => [p.id,p])),
    ways: [
      { id:'direct', nodes:['a','b'], tags:{ highway:'footway', surface } },
      { id:'detour', nodes:['a','c','b'], tags:{ highway:'footway', surface:'asphalt' } }
    ]
  };
}

describe('wheelchair-aware routes and entrances', () => {
  it('rejects a high lip, a locked entrance and an opening narrower than the equipment', () => {
    const route = (tags: Record<string,string>) => astar(buildGraph(paths(tags), chair, [], 90), 'a','b');
    expect(route({ entrance:'main', 'door:threshold':'70 mm' })).toBeNull();
    expect(route({ barrier:'kerb', kerb:'lowered', 'kerb:height':'8 cm' })).toBeNull();
    expect(route({ entrance:'yes', locked:'yes' })).toBeNull();
    expect(route({ entrance:'main', 'entrance:width':'85 cm' })).toBeNull();
    expect(route({ entrance:'main', 'entrance:width':'95 cm', 'threshold:height':'1 cm' })).not.toBeNull();
  });
  it('prefers a smoother detour for wheels and reports rough or unknown sections', () => {
    const walk = astar(buildGraph(paths({}), foot), 'a','b')!;
    const roll = astar(buildGraph(paths({}), chair), 'a','b')!;
    expect(walk.nodes).toEqual(['a','b']);
    expect(roll.nodes).toEqual(['a','c','b']);
    expect(surfaceReview(walk)).toContain('uneven');
    expect(surfaceReview(astar(buildGraph(paths({},'unsurveyed'), chair), 'a','b')!)).toContain('unknown');
    expect(astar(buildGraph(paths({ smoothness:'impassable' }), chair), 'a','b')).toBeNull();
  });
  it('keeps unmapped entrances unverified and reads concrete width only at the destination', () => {
    const entrance = node('b', .001, { entrance:'main', 'door:width':'95 cm', wheelchair:'limited' });
    const text = entranceCheck(entrance, chair, 90);
    expect(text).toContain('95 cm');
    expect(text).toContain('Limited wheelchair');
    expect(entranceCheck(node('a', 0), chair, 90)).toContain('map point');
    const path = [node('a', 0), entrance];
    const fix = { at:5000, lat:0, lon:.001, heading:90, speed:1, accuracy:2 };
    expect(routeGuidance(fix, path, null, 5000, text).message).toContain('95 cm');
    expect(routeGuidance({ ...fix, lat:.003 }, path, null, 5000, text).message).not.toContain('95 cm');
  });
});

describe('surface evidence', () => {
  it('matches motion to the location at sensor time instead of the latest position', () => {
    const old = { at:7000, lat:0, lon:0, heading:null, speed:null, accuracy:5 };
    const next = { ...old, at:9990, lon:.0002 };
    expect(surfaceLocation([old,next], 7100, 10_000)).toBe(old);
    expect(surfaceLocation([next], 7100, 10_000)).toBeNull();
    expect(surfaceLocation([{ ...old, accuracy:40 }], 7100, 10_000)).toBeNull();
    expect(surfaceLocation([old], 7100, 15_000)).toBeNull();
  });
  it('rejects malformed probabilities or motion amplitudes', () => {
    expect(surfaceSuggestion([0,NaN,1], .4)).toBeNull();
    expect(surfaceSuggestion([0,2,0], .4)).toBeNull();
    expect(surfaceSuggestion([0,.9,.1], NaN)).toBeNull();
  });
});
