import { describe, expect, it } from 'vitest';
import { FeedbackEngine, FeedbackEvent, FeedbackOutput, Priority } from '../src/core/feedback';
import { parseCommand } from '../src/core/router';
import { localize } from '../src/core/i18n';
import { woodworthItd } from '../src/core/spatial';
import { dotsOf, translateEnglish, translateHindi, vibrationPattern } from '../src/modules/braille/braille';
import { answer, embed, cosine, search, Memory } from '../src/modules/scene/memory';
import { findTarget, findUpiDetails, positionWords, upiLink, VPA_RE } from '../src/modules/kiosk/kiosk';
import { cer } from '../src/core/ocr';

function recorder() {
  const shown: { e: FeedbackEvent; interrupt: boolean }[] = [];
  let cleared = 0;
  const out: FeedbackOutput = { show: (e, interrupt) => shown.push({ e, interrupt }), clear: () => { cleared++; } };
  return { out, shown, cleared: () => cleared };
}
const ev = (key: string, priority: Priority, risk = 1, message = key): FeedbackEvent => ({ key, priority, message, risk, haptic: 'near' });

describe('feedback engine', () => {
  it('shows only the single highest-priority event', () => {
    const r = recorder();
    const f = new FeedbackEngine([r.out]);
    f.replace('sound', [ev('doorbell', Priority.INFO)]);
    f.replace('guide', [ev('chair', Priority.WARNING, 2)]);
    f.replace('guide2', [ev('stop', Priority.DANGER, 0.1)]);
    expect(f.current?.key).toBe('stop');
    expect(r.shown[r.shown.length - 1].interrupt).toBe(true);
  });
  it('never repeats an unchanged event (quiet by default)', () => {
    const r = recorder();
    const f = new FeedbackEngine([r.out]);
    f.replace('guide', [ev('chair', Priority.WARNING)]);
    f.replace('guide', [ev('chair', Priority.WARNING)]);
    f.replace('guide', [ev('chair', Priority.WARNING)]);
    expect(r.shown.length).toBe(1);
  });
  it('clears outputs when every source is quiet', () => {
    const r = recorder();
    const f = new FeedbackEngine([r.out]);
    f.replace('guide', [ev('chair', Priority.WARNING)]);
    f.clear('guide');
    expect(f.current).toBeNull();
    expect(r.cleared()).toBe(1);
  });
  it('higher risk wins within the same priority', () => {
    const f = new FeedbackEngine([]);
    f.replace('a', [ev('far', Priority.WARNING, 0.5), ev('near', Priority.WARNING, 3)]);
    expect(f.current?.key).toBe('near');
  });
});

describe('router', () => {
  it('routes English and Hindi requests', () => {
    expect(parseCommand('What is in front of me?')).toMatchObject({ kind: 'open', tool: 'guide' });
    expect(parseCommand('Where did I leave my keys')).toMatchObject({ kind: 'open', tool: 'memory' });
    expect(parseCommand('listen for horns')).toMatchObject({ kind: 'open', tool: 'sound' });
    expect(parseCommand('read this letter')).toMatchObject({ kind: 'open', tool: 'read' });
    expect(parseCommand('start hands-free control')).toMatchObject({ kind: 'open', tool: 'control' });
    expect(parseCommand('नक्शा दिखाओ')).toMatchObject({ kind: 'open', tool: 'routes' });
    expect(parseCommand('रुको').kind).toBe('stop');
    expect(parseCommand('stop guide').kind).toBe('stop');
    expect(parseCommand('help me').kind).toBe('sos');
    expect(parseCommand('blah blah').kind).toBe('unknown');
  });
});

describe('localization', () => {
  it('translates safety alerts to Hindi', () => {
    expect(localize('Siren nearby', 'hi-IN')).toBe('पास में सायरन');
    expect(localize('STOP, person ahead', 'hi-IN')).toContain('रुकिए');
    expect(localize('Chair, left, 2 metres', 'en-IN')).toBe('Chair, left, 2 metres');
  });
});

describe('spatial audio', () => {
  it('Woodworth ITD is zero ahead and about 0.66 ms at 90 degrees', () => {
    expect(woodworthItd(0)).toBe(0);
    expect(woodworthItd(Math.PI / 2) * 1000).toBeCloseTo(0.656, 2);
  });
});

describe('braille', () => {
  it('encodes English letters, capitals and numbers', () => {
    const cells = translateEnglish('Ab 12');
    expect(cells.map((c) => dotsOf(c.mask).join(''))).toEqual(['6', '1', '12', '', '3456', '1', '12']);
  });
  it('encodes Hindi with Bharati rules', () => {
    const cells = translateHindi('कमल');
    expect(cells.map((c) => dotsOf(c.mask).join(''))).toEqual(['13', '134', '123']);
    expect(dotsOf(translateHindi('क्ष')[0].mask).join('')).toBe('12345');
  });
  it('produces a six-pulse vibration per cell', () => {
    expect(vibrationPattern(translateEnglish('a')).length).toBe(12);
  });
});

describe('scene memory', () => {
  const now = Date.now();
  const mk = (note: string, place: string, ageH: number): Memory => ({ id: note, note, place, objects: [], at: now - ageH * 3600e3, vector: embed(`${note} ${place}`) });
  it('finds keys with synonyms and prefers recent memories', () => {
    const list = [mk('Wallet in the drawer', 'bedroom', 1), mk('Keys on the shelf by the door', 'hallway', 30), mk('Keys on the kitchen table', 'kitchen', 2)];
    const hits = search('where did I leave my key?', list, now);
    expect(hits[0].m.place).toBe('kitchen');
    expect(cosine(embed('my spectacles'), embed('glasses on the desk'))).toBeGreaterThan(0.2);
  });
  it('answers politely when nothing matches', () => {
    expect(answer('zzzz qqqq')).toMatch(/no saved memory/);
  });
});

describe('kiosk and payments', () => {
  const lines = [
    { text: 'Patient registration', x0: 700, y0: 300, x1: 950, y1: 340, confidence: 90 },
    { text: 'Pharmacy', x0: 50, y0: 50, x1: 200, y1: 80, confidence: 88 },
    { text: 'Billing', x0: 400, y0: 650, x1: 520, y1: 690, confidence: 85 }
  ];
  it('finds a label despite OCR errors and says where it is', () => {
    const f = findTarget('registraton', lines)!;
    expect(f.line.text).toBe('Patient registration');
    expect(positionWords(f.line, 1000, 750)).toBe('at the middle right');
    expect(positionWords(lines[1], 1000, 750)).toBe('at the top left');
    expect(findTarget('emergency', lines)).toBeNull();
  });
  it('validates UPI IDs and builds a deep link', () => {
    expect(VPA_RE.test('asha.k@okbank')).toBe(true);
    expect(VPA_RE.test('not an id')).toBe(false);
    expect(findUpiDetails('Pay to: City Clinic\nUPI: cityclinic@icici\nAmount ₹ 1,250.50')).toEqual({ vpa: 'cityclinic@icici', amount: '1250.50', name: 'City Clinic' });
    expect(upiLink('a@b', 'Shop', '10', '')).toBe('upi://pay?pa=a%40b&pn=Shop&am=10.00&cu=INR');
  });
  it('computes character error rate', () => {
    expect(cer('hello', 'hello')).toBe(0);
    expect(cer('hello', 'helo')).toBeCloseTo(0.2);
  });
});
