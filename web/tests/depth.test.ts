import { describe, it, expect } from 'vitest';
import { assessSurface, fitInverseDepth, GRID_SIZE, SurfaceGate } from '../src/modules/guide/depthGeometry';
import { depthWarning, packRgb } from '../src/modules/guide/depth';
import { Priority } from '../src/core/feedback';

const camera = { width: 480, height: 480, focal: 360, cameraHeight: 1.15, pitchDownRad: .32 };
const prediction = (metres: number) => .1 + 1.2 / metres;
const anchors = Array.from({ length: 25 }, (_, i) => {
  const metres = .55 + i * .18;
  return { prediction: prediction(metres), metres };
});
const n = GRID_SIZE;
function plane(delta: number, cols = [10,11,12,13]) {
  return Array.from({ length: n * n }, (_, i) => {
    const row = Math.floor(i / n), col = i % n;
    const ray = ((row + .5) / n - .5) * 480 / camera.focal;
    const down = Math.sin(.32) + ray * Math.cos(.32);
    const surface = row >= 16 && row <= 20 && cols.includes(col) ? delta : 0;
    return prediction((1.15 - surface) / Math.max(.05, down));
  });
}

describe('Project Guideline depth input and inverse-depth calibration', () => {
  it('preserves RGB order while removing alpha at both ends', () => {
    const data = new Uint8ClampedArray(192 * 192 * 4);
    data.set([2, 18, 210, 255], 0);
    data.set([22, 88, 33, 255], data.length - 4);
    const packed = atob(packRgb(data));
    expect(packed.length).toBe(192 * 192 * 3);
    expect(packed.slice(0, 3)).toBe(String.fromCharCode(2, 18, 210));
    expect(packed.slice(-3)).toBe(String.fromCharCode(22, 88, 33));
    expect(() => packRgb(new Uint8ClampedArray(1))).toThrow();
  });
  it('fits measured anchors robustly and rejects extrapolated or non-finite predictions', () => {
    const fit = fitInverseDepth([...anchors, { prediction: .72, metres: 5 }, { prediction: .67, metres: 5.9 }])!;
    expect(fit.inliers).toBe(25);
    expect(fit.estimate(prediction(2.25))).toBeCloseTo(2.25);
    expect(fit.estimate(null)).toBeNull();
    expect(fit.estimate(NaN)).toBeNull();
    expect(fit.estimate(20)).toBeNull();
  });
  it('does not infer metres from sparse, flat, reversed or inconsistent references', () => {
    expect(fitInverseDepth(anchors.slice(0, 11))).toBeNull();
    expect(fitInverseDepth(anchors.map(a => ({ ...a, metres: 1 })))).toBeNull();
    expect(fitInverseDepth(anchors.map(a => ({ ...a, prediction: -a.prediction })))).toBeNull();
    expect(fitInverseDepth(anchors.map((a, i) => ({ ...a, metres: i % 2 ? a.metres : 7 })))).toBeNull();
  });
});

describe('mobility-aware surface hints', () => {
  it('keeps a relative map without tilt and rejects uniform or missing depth', () => {
    expect(assessSurface(plane(-.4), { ...camera, pitchDownRad: null }, 1, true)).toMatchObject({quality:'relative', kind:null});
    expect(assessSurface(plane(-.4), camera, 1, true, [])).toMatchObject({quality:'relative', kind:null});
    for (const value of [null, NaN, 3]) expect(assessSurface(Array(576).fill(value), camera, 1, true).quality).toBe('missing');
  });
  it('distinguishes a plane hypothesis from a measured calibration and rejects isolated spikes', () => {
    expect(assessSurface(plane(-.35), camera, 1, true)).toMatchObject({ quality:'plane', kind:'drop' });
    expect(assessSurface(plane(.3), camera, 1, true)).toMatchObject({ quality:'plane', kind:'rise' });
    expect(assessSurface(plane(-.35, [12]), camera, 1, true).kind).toBeNull();
    expect(assessSurface(plane(0), camera, 1, true).kind).toBeNull();
    expect(assessSurface(plane(-.12), camera, 1, true, anchors)).toMatchObject({ quality:'calibrated', kind:'drop' });
    expect(assessSurface(plane(-.12), camera, 1, false, anchors).kind).toBeNull();
    expect(assessSurface(plane(-.12), camera, 1, true).kind).toBeNull();
  });
  it('does not call a missing patch a drop, or flag a barrier outside the profile width', () => {
    const missing: Array<number|null> = plane(0);
    for (let i = 16; i <= 20; i++) missing.fill(null, n*i + 10, n*i + 14);
    expect(assessSurface(missing, camera, 1, true).kind).toBeNull();
    const side = plane(.3, [15,16,17]);
    expect(assessSurface(side, camera, .6, true, anchors).kind).toBeNull();
    expect(assessSurface(side, camera, 1.4, true, anchors).kind).toBe('rise');
  });
  it('requires two separate consistent frames and offers no crossing or clearance assurance', () => {
    const gate = new SurfaceGate();
    const drop = assessSurface(plane(-.35), camera, 1, true);
    expect(gate.update(drop, 100)).toBeNull();
    expect(gate.update(drop, 100)).toBeNull();
    expect(gate.update(drop, 400)).toBeNull();
    expect(gate.update(drop, 1200)).toBeNull();
    expect(gate.update({ ...drop, row: 4 }, 1500)).toBeNull();
    expect(gate.update(drop, 1800)).toBeNull();
    expect(gate.update(drop, 2050)).toBe('drop');
    gate.reset();
    expect(gate.update(drop, 2150)).toBeNull();
    const event = depthWarning('drop', true);
    expect(event.priority).toBe(Priority.WARNING);
    expect(event.message).toContain('ramp');
    expect(event.message).not.toMatch(/safe|clear|metre/i);
  });
});
