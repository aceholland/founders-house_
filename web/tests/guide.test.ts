import { describe, expect, it } from 'vitest';
import { Priority } from '../src/core/feedback';
import { CameraModel, defaultFocal, groundDistance, observe, pitchFromBeta, sizeDistance } from '../src/modules/guide/estimate';
import { GuideRisk, Obstacle } from '../src/modules/guide/risk';
import { ClosingTracker } from '../src/modules/guide/tracker';

const W = 480, H = 640;
const cam = (pitchDeg: number | null): CameraModel => ({
  width: W, height: H, focal: defaultFocal(W, H), pitchDownRad: pitchDeg === null ? null : (pitchDeg * Math.PI) / 180, cameraHeight: 1.2
});
const ob = (o: Partial<Obstacle>): Obstacle => ({ label: 'chair', direction: 'ahead', metres: 2, inPath: true, ttc: null, estimated: false, pan: 0, ...o });

describe('distance estimation', () => {
  it('recovers ground distance from camera height and tilt', () => {
    const c = cam(20);
    // A point 3 m ahead on the floor appears at angle atan(1.2/3) below horizontal.
    const angle = Math.atan(1.2 / 3) - (20 * Math.PI) / 180;
    const y = H / 2 + Math.tan(angle) * c.focal;
    expect(groundDistance(y, c)!).toBeCloseTo(3, 5);
    expect(groundDistance(H / 2 - 200, c)).toBeNull(); // above the horizon
    expect(groundDistance(H, c)).toBeNull(); // contact point outside the frame
  });
  it('estimates from known size: a 1.65 m person', () => {
    const c = cam(null);
    const h = (c.focal * 1.65) / 4;
    const s = sizeDistance({ label: 'person', score: 1, x: 200, y: 100, w: 60, h }, c)!;
    expect(s.metres).toBeCloseTo(4, 5);
    expect(s.clipped).toBe(false);
  });
  it('flags in-path objects and their side', () => {
    const c = cam(15);
    const ahead = observe({ label: 'chair', score: 1, x: 200, y: 300, w: 80, h: 120 }, c, 1.0);
    const right = observe({ label: 'chair', score: 1, x: 420, y: 300, w: 50, h: 120 }, c, 1.0);
    expect(ahead.inPath).toBe(true);
    expect(ahead.direction).toBe('ahead');
    expect(right.direction).toBe('right');
    expect(ahead.metres).not.toBeNull();
  });
  it('reads phone tilt from orientation beta', () => {
    expect(pitchFromBeta(90)).toBe(0);
    expect(pitchFromBeta(70)! * 180 / Math.PI).toBeCloseTo(20);
    expect(pitchFromBeta(null)).toBeNull();
  });
});

describe('single top-risk prioritizer and shield', () => {
  it('stays quiet when nothing is near', () => {
    expect(new GuideRisk().prioritize([ob({ metres: 7 })], 0.5, 1)).toBeNull();
  });
  it('warns about the biggest risk only, with distance band', () => {
    const e = new GuideRisk().prioritize([ob({ label: 'chair', metres: 3, inPath: false, direction: 'left' }), ob({ label: 'person', metres: 2.1, inPath: true })], 0.5, 1)!;
    expect(e.priority).toBe(Priority.WARNING);
    expect(e.message).toBe('Person, ahead, 2 metres');
  });
  it('vehicles outrank furniture at the same distance (class weight)', () => {
    const e = new GuideRisk().prioritize([ob({ label: 'chair', metres: 2.5, inPath: false, direction: 'left' }), ob({ label: 'car', metres: 2.5, inPath: false, direction: 'right' })], 0.5, 1)!;
    expect(e.message.startsWith('Car')).toBe(true);
  });
  it('issues STOP inside the stop range', () => {
    const e = new GuideRisk().prioritize([ob({ metres: 0.7, inPath: true })], 0.5, 1)!;
    expect(e.priority).toBe(Priority.DANGER);
    expect(e.message).toBe('STOP, chair ahead');
    expect(e.haptic).toBe('stop');
  });
  it('issues STOP for a closing obstacle (time to collision)', () => {
    const e = new GuideRisk().prioritize([ob({ label: 'motorcycle', metres: 4, inPath: true, ttc: 1.2 })], 0.5, 1)!;
    expect(e.priority).toBe(Priority.DANGER);
    expect(e.message).toBe('STOP, motorcycle closing ahead');
  });
  it('keeps the same band for small jitter so speech is not repeated', () => {
    const r = new GuideRisk();
    const a = r.prioritize([ob({ metres: 2.0 })], 0.5, 1)!;
    const b = r.prioritize([ob({ metres: 2.2 })], 0.5, 1)!;
    expect(b.message).toBe(a.message);
  });
});

describe('Kalman closing tracker', () => {
  it('estimates time to collision for an approaching object', () => {
    const t = new ClosingTracker();
    const box = { label: 'car', left: 100, top: 100, right: 200, bottom: 200 };
    let ttc: number | null = null;
    for (let i = 0; i < 20; i++) {
      const z = 8 - i * 0.2; // 2 m/s closing at 10 Hz; true TTC at the end is 2.1 s
      ttc = t.update([{ box, z }], 1000 + i * 100)[0];
    }
    expect(ttc).not.toBeNull();
    // The estimate is deliberately conservative (lower-bound closing speed), so it may read later, never earlier.
    expect(ttc!).toBeGreaterThan(2.1);
    expect(ttc!).toBeLessThan(4);
    // It must reach the 2 s STOP region before impact as the object keeps closing.
    for (let i = 20; i < 32; i++) ttc = t.update([{ box, z: 8 - i * 0.2 }], 1000 + i * 100)[0];
    expect(ttc!).toBeLessThan(2);
  });
  it('returns nothing for a static object', () => {
    const t = new ClosingTracker();
    const box = { label: 'chair', left: 100, top: 100, right: 200, bottom: 200 };
    let ttc: number | null = 0;
    for (let i = 0; i < 10; i++) ttc = t.update([{ box, z: 3 }], 1000 + i * 100)[0];
    expect(ttc).toBeNull();
  });
});
