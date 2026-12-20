import { describe, expect, it } from 'vitest';
import { cameraHeading, guidanceFix, travelCourse } from '../src/core/heading';
import { HAPTICS } from '../src/core/haptics';
import { WalkFrame, WalkVision, travelObservation } from '../src/modules/guide/walkVision';
import { observe } from '../src/modules/guide/estimate';
import { routeGuidance, steerCue } from '../src/modules/routes/steer';

const now = 20_000;
const fix = { lat: 0, lon: 0, speed: 1, heading: 0, accuracy: 3, at: now };
const camera = { width: 640, height: 480, focal: 400, pitchDownRad: null, cameraHeight: 1 };
const box = { x: 300, y: 50, w: 40, h: 180, score: .95, label: 'chair' }; // centre, 2 m
const frame: WalkFrame = {
  boxes: [box], camera, clearance: 1, sensitivity: 1, wheels: false,
  yaw: { yaw: 10, rate: 0, turning: false }, compass: 90, fix, now, wallTime: now
};

describe('Walk direction estimates', () => {
  it('uses only timely motion with valid coordinates, heading and precision', () => {
    expect(travelCourse(fix, now)).toBe(0);
    for (const fields of [{ speed: .6 }, { speed: NaN }, { heading: 360 }, { heading: -1 },
      { accuracy: NaN }, { accuracy: 16 }, { at: now + 1 }, { lon: 181 }, { lat: NaN }]) {
      expect(travelCourse({ ...fix, ...fields }, now)).toBeNull();
    }
    expect(guidanceFix(fix, now + 5001)).toBe(false);
  });
  it('rejects relative and flat-phone compass readings', () => {
    const e = { alpha: 270, beta: 90, gamma: 0, absolute: true };
    expect(cameraHeading(e)).toBeCloseTo(90);
    expect(cameraHeading({ ...e, absolute: false })).toBeNull();
    expect(cameraHeading({ ...e, beta: 0 })).toBeNull();
    expect(cameraHeading({ ...e, absolute: false, webkitCompassHeading: 90, webkitCompassAccuracy: -1 })).toBeNull();
  });
  it('rotates the same screen-centred obstacle relative to travel, including behind', () => {
    const run = (heading: number) => new WalkVision().update({ ...frame, fix: { ...fix, heading } });
    expect(run(0).observations[0]).toMatchObject({ direction: 'right', inPath: false, clock: 3, pan: 1 });
    expect(run(90).observations[0]).toMatchObject({ direction: 'ahead', inPath: true, clock: 12 });
    expect(run(180).observations[0]).toMatchObject({ direction: 'left', inPath: false, clock: 9, pan: -1 });
    expect(run(270).observations[0]).toMatchObject({ direction: 'behind', inPath: false, clock: 6 });
    expect(run(180).events[0].haptic).toBe('nearLeft');
    expect(run(0).events[0].haptic).toBe('nearRight');
    expect(HAPTICS.nearLeft).not.toEqual(HAPTICS.nearRight);
    expect(run(0).referenceYaw).toBe(-80);
  });
  it('rechecks width after rotating the corridor', () => {
    const obs = observe(box, camera, 1);
    expect(travelObservation(obs, camera, .8, 18).inPath).toBe(false);
    expect(travelObservation(obs, camera, 1.2, 18).inPath).toBe(true);
    expect(travelObservation(obs, camera, .8, 180).inPath).toBe(false);
  });
  it('labels fallback after GPS or absolute compass drops out and preserves STOP', () => {
    for (const input of [{ wallTime: now + 5001 }, { compass: null }, { fix: null }]) {
      const r = new WalkVision().update({ ...frame, ...input, boxes: [{ ...box, h: 360 }] });
      expect(r.basis).toBe('camera');
      expect(r.events[0].haptic).toBe('stop');
      expect(r.events[0].message).toMatch(/^STOP.*Camera relative/);
    }
  });
  it('retains the closing vehicle ahead of travel when a rapid turn brings something else into view', () => {
    const vision = new WalkVision();
    const car = { ...box, label: 'car', h: 100 };
    vision.update({ ...frame, compass: 0, boxes: [car] });
    vision.update({ ...frame, compass: 0, boxes: [{ ...car, h: 150 }], now: now + 250 });
    const turned = { ...frame, yaw: { yaw: 100, rate: 140, turning: true }, now: now + 500 };
    const r = vision.update(turned);
    expect(r.events[0].message).toMatch(/^STOP.*Car approaching ahead/);
    expect(r.events[0].haptic).toBe('stop');
    expect(vision.update({ ...turned, now: now + 8000 }).events).toHaveLength(0);
    vision.reset();
    expect(vision.world.all()).toHaveLength(0);
  });
  it('preserves a close danger through brief camera dropout without inventing a direction', () => {
    const vision = new WalkVision();
    const close = { ...frame, compass: 0, boxes: [{ ...box, h: 360 }] };
    vision.update(close);
    const missing = vision.update({ ...frame, boxes: [], compass: null,
      yaw: { yaw: null, rate: 0, turning: true }, now: now + 100 });
    expect(missing.events[0].message).toMatch(/^STOP.*direction unknown.*Seen moments ago/);
    expect(missing.events[0].pan).toBeUndefined();
    expect(missing.events[0].haptic).toBe('stop');
    expect(vision.update({ ...close, now: now + 250 }).events).toHaveLength(1);
  });
  it('uses a fresh compass when the relative orientation is stalled mid-turn', () => {
    const vision = new WalkVision();
    vision.update({ ...frame, compass: 0 });
    vision.update({ ...frame, compass: 0, now: now + 150 });
    const turned = vision.update({ ...frame, now: now + 300, boxes: [] });
    expect(turned.events[0].message).toMatch(/Chair ahead.*Seen moments ago/);
  });
});

describe('shared route guidance', () => {
  const path = [{ lat: 0, lon: 0 }, { lat: .001, lon: 0 }];
  it('does not infer arrival or a route direction from a distant endpoint projection', () => {
    const away = { ...fix, lat: .001, lon: .001 };
    expect(steerCue(away, 0, path)).toBeNull();
    expect(routeGuidance(away, path, 0, now)).toMatchObject({ status: 'off-route', cue: null });
    expect(routeGuidance({ ...away, lon: .0001 }, path, 0, now).status).toBe('waiting');
  });
  it('requires endpoint proximity with precision, freshness and a usable path', () => {
    const end = { ...fix, ...path[1] };
    expect(routeGuidance(end, path, null, now).status).toBe('near');
    expect(routeGuidance({ ...end, accuracy: 10 }, path, null, now).status).toBe('waiting');
    expect(routeGuidance({ ...end, accuracy: NaN }, path, null, now).status).toBe('unavailable');
    expect(routeGuidance(end, path, null, now + 5001).status).toBe('unavailable');
    expect(routeGuidance(end, [], 0, now).status).toBe('unavailable');
    expect(routeGuidance(end, [end, end], 0, now).status).toBe('unavailable');
    expect(routeGuidance(end, [end, ...path], 0, now).status).not.toBe('near');
  });
  it('uses movement before compass, with separate turn signatures and no crossing assurance', () => {
    expect(routeGuidance(fix, path, 90, now).cue?.word).toBe('on course');
    expect(routeGuidance({ ...fix, heading: 90 }, path, 0, now).event?.haptic).toBe('turnLeft');
    expect(routeGuidance({ ...fix, heading: 270 }, path, 0, now).event?.haptic).toBe('turnRight');
    expect(routeGuidance({ ...fix, speed: 0 }, path, 90, now).message).toMatch(/relative to phone/i);
    expect(routeGuidance({ ...fix, speed: 0 }, path, null, now).status).toBe('waiting');
  });
});
