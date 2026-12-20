import { describe, expect, it } from 'vitest';
import { bestMatch, enrollTemplate, estimateAlignment, inversePoint, mapPoint, Person, SIDE, unit } from '../src/modules/social/faces';
import { lookAheadPoint, relativeAngle, steerCue } from '../src/modules/routes/steer';
import { clearerSide, Obstacle } from '../src/modules/guide/risk';
import { matchAction } from '../src/core/voice';
import { findStepTarget, nextStepIndex, WORKFLOWS } from '../src/modules/kiosk/kiosk';
import { phrasesInText } from '../src/modules/sign/SignAvatar';

const REF = [[0.31556875, 0.4615741], [0.6826229, 0.4615741], [0.5002625, 0.6405054], [0.3494719, 0.824692], [0.6534365, 0.824692]];

describe('face memory (Intel 0095 alignment and matching)', () => {
  it('maps a frontal face onto the 128 px target, and back', () => {
    // A face twice the target size, shifted by (300, 200), slightly rotated.
    const ang = 0.1, s = 2.2;
    const pts = REF.map(([x, y]) => { const X = x * SIDE * s, Y = y * SIDE * s; return { x: 300 + X * Math.cos(ang) - Y * Math.sin(ang), y: 200 + X * Math.sin(ang) + Y * Math.cos(ang) }; });
    const al = estimateAlignment(pts, 1280, 960)!;
    expect(al).not.toBeNull();
    const m = mapPoint(al, pts[2]);
    expect(m.x).toBeCloseTo(REF[2][0] * SIDE, 3);
    expect(m.y).toBeCloseTo(REF[2][1] * SIDE, 3);
    const back = inversePoint(al, m);
    expect(back.x).toBeCloseTo(pts[2].x, 3);
  });
  it('rejects small, tilted or profile faces', () => {
    const tiny = REF.map(([x, y]) => ({ x: 100 + x * 40, y: 100 + y * 40 }));
    expect(estimateAlignment(tiny, 640, 480)).toBeNull();
    const profile = REF.map(([x, y], i) => ({ x: 200 + x * 300 + (i === 2 ? 120 : 0), y: 100 + y * 300 }));
    expect(estimateAlignment(profile, 1280, 960)).toBeNull();
  });
  it('enrols only consistent samples and matches conservatively', () => {
    const base = Array.from({ length: 256 }, (_, i) => Math.sin(i));
    const noisy = (k: number) => base.map((v, i) => v + 0.15 * Math.sin(i * k));
    const t = enrollTemplate([noisy(3), noisy(5), noisy(7)])!;
    expect(t).not.toBeNull();
    expect(enrollTemplate([base, base.map((v) => -v), base])).toBeNull();
    const other = Array.from({ length: 256 }, (_, i) => Math.cos(i * 1.7));
    const people: Person[] = [{ id: 'a', name: 'Ravi', vector: t, enrolledAt: 0 }, { id: 'b', name: 'Asha', vector: unit(other)!, enrolledAt: 0 }];
    expect(bestMatch(noisy(11), people)?.person.name).toBe('Ravi');
    expect(bestMatch(Array.from({ length: 256 }, (_, i) => Math.sin(i * 0.37 + 2)), people)).toBeNull();
    // Two near-identical templates: refuse to choose (separation rule).
    expect(bestMatch(noisy(11), [people[0], { ...people[0], id: 'c', name: 'Twin' }])).toBeNull();
  });
});

describe('route steering from the direction of travel (pure pursuit)', () => {
  const route = [{ lat: 12.97, lon: 77.59 }, { lat: 12.9709, lon: 77.59 }, { lat: 12.9709, lon: 77.5909 }]; // north 100 m, then east
  it('finds a target point 8 m ahead along the route', () => {
    const la = lookAheadPoint({ lat: 12.97, lon: 77.59 }, route)!;
    expect(la.target.lat).toBeGreaterThan(12.97);
    expect(la.remaining).toBeGreaterThan(190);
  });
  it('says on course, bear, turn or turn around from the heading', () => {
    const here = { lat: 12.9702, lon: 77.59 };
    expect(steerCue(here, 0, route)!.word).toBe('on course');
    expect(steerCue(here, 30, route)!.word).toBe('bear left');
    expect(steerCue(here, 300, route)!.word).toBe('turn right');
    expect(steerCue(here, 180, route)!.word).toBe('turn around');
    expect(steerCue(here, 30, route)!.curvature).toBeLessThan(0);
    expect(relativeAngle(350, 10)).toBe(20);
  });
});

describe('clearer-side hint', () => {
  const o = (direction: Obstacle['direction'], metres: number): Obstacle => ({ label: 'chair', direction, metres, inPath: false, ttc: null, estimated: false, pan: 0 });
  it('suggests the free side, and nothing when both sides are busy', () => {
    expect(clearerSide([o('left', 1.5)], [], 3, 0)).toBe('right');
    expect(clearerSide([o('right', 1.5)], [], 3, 0)).toBe('left');
    expect(clearerSide([o('right', 1.5), o('left', 2)], [], 3, 0)).toBeNull();
    expect(clearerSide([], ['left'], 3, 0)).toBe('right');
    expect(clearerSide([], [], 3, 0.5)).toBe('left');
  });
});

describe('voice commands', () => {
  const acts = [
    { say: ['read', 'read this'], run: () => undefined },
    { say: ['find', 'where is'], run: () => undefined },
    { say: ['कौन है'], run: () => undefined }
  ];
  it('matches the longest phrase and passes the rest of the sentence', () => {
    expect(matchAction('Read this', acts)?.action.say[0]).toBe('read');
    expect(matchAction('find patient registration', acts)?.rest).toBe('patient registration');
    expect(matchAction('where is the billing counter', acts)?.rest).toBe('the billing counter');
    expect(matchAction('यह कौन है', acts)).not.toBeNull();
    expect(matchAction('reading glasses', acts)).toBeNull();
  });
});

describe('automated kiosk workflow', () => {
  const L = (text: string, y: number) => ({ text, x0: 100, y0: y, x1: 300, y1: y + 30, confidence: 90 });
  const wf = WORKFLOWS[0];
  it('finds the current step button and advances when the screen changes', () => {
    const home = [L('Welcome to City Hospital', 20), L('New Registration', 200), L('Pharmacy', 300)];
    expect(findStepTarget(wf.steps[0], home)?.line.text).toBe('New Registration');
    expect(nextStepIndex(wf, 0, home)).toBe(0);
    const mobile = [L('Enter mobile number', 150), L('Back', 400)];
    expect(nextStepIndex(wf, 0, mobile)).toBe(1);
    const confirm = [L('Please confirm your details', 100), L('Confirm', 380)];
    expect(nextStepIndex(wf, 1, confirm)).toBe(2);
  });
});

describe('sign avatar phrase finder', () => {
  it('finds vocabulary phrases in order, longest first', () => {
    expect(phrasesInText('Good morning teacher, thank you!', ['good morning', 'teacher', 'thank you', 'good night'])).toEqual(['good morning', 'teacher', 'thank you']);
    expect(phrasesInText('nothing here', ['hello'])).toEqual([]);
  });
});
