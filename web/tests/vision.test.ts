import { describe, expect, it } from 'vitest';
import { Priority } from '../src/core/feedback';
import { WorldModel, whereWords } from '../src/modules/guide/worldModel';
import { yawFromOrientation } from '../src/core/orientation';
import { parseUpiQr, parseUpiResponse, paymentLink, spokenAmount, yesOrNo } from '../src/modules/kiosk/upi';
import { parseCommand } from '../src/core/router';

describe('intelligent vision layer (world memory across head turns)', () => {
  it('keeps a fast car as the top danger after the head turns to a plant', () => {
    const w = new WorldModel();
    // Facing ahead (yaw 0): a car straight ahead closes at 28 m/s (about 100 km/h), seen at 10 fps.
    [30, 27.2, 24.4, 21.6, 18.8, 16].forEach((m, i) => w.update([{ label: 'car', cameraBearingDeg: 0, metres: m }], 0, 1000 + i * 100));
    // The user turns their head 60 degrees left; the camera now sees only a plant 1.5 m ahead.
    const now = 1800;
    w.update([{ label: 'potted plant', cameraBearingDeg: 0, metres: 1.5 }], -60, now);
    const ranked = w.ranked(-60, now);
    expect(ranked[0].label).toBe('car');
    expect(ranked[0].inView).toBe(false);
    expect(ranked[0].where).toBe('on your right');
    const plantRisk = ranked.find((t) => t.label === 'potted plant')!.risk;
    const alert = w.memoryAlert(-60, now, plantRisk)!;
    expect(alert).not.toBeNull();
    expect(alert.priority).toBe(Priority.DANGER);
    expect(alert.message).toMatch(/^STOP, Car approaching on your right/);
    expect(w.describe(-60, now)).toMatch(/car on your right.*approaching \(seen a moment ago\)/);
  });

  it('re-associates the same car when it comes back into view after the turn', () => {
    const w = new WorldModel();
    [20, 19, 18].forEach((m, i) => w.update([{ label: 'car', cameraBearingDeg: 10, metres: m }], 0, i * 100));
    w.update([], -50, 400);
    w.update([{ label: 'car', cameraBearingDeg: 10, metres: 16 }], 0, 600);
    expect(w.all().filter((t) => t.label === 'car').length).toBe(1);
  });

  it('forgets objects after a few seconds and stays quiet about distant still objects', () => {
    const w = new WorldModel();
    w.update([{ label: 'chair', cameraBearingDeg: 0, metres: 4 }], 0, 0);
    w.update([{ label: 'chair', cameraBearingDeg: 0, metres: 4 }], 0, 100);
    w.update([], 90, 200);
    expect(w.memoryAlert(90, 200, 0)).toBeNull();
    w.update([], 90, 3000);
    expect(w.all().length).toBe(0);
  });

  it('describes directions relative to where the user faces now', () => {
    expect(whereWords(0)).toBe('ahead');
    expect(whereWords(-40)).toBe('ahead on your left');
    expect(whereWords(90)).toBe('on your right');
    expect(whereWords(-140)).toBe('behind you on the left');
    expect(whereWords(179)).toBe('behind you');
  });

  it('computes yaw from device orientation while the phone is upright', () => {
    expect(yawFromOrientation(0, 90, 0)).toBeCloseTo(0, 5);
    expect(yawFromOrientation(90, 90, 0)).toBeCloseTo(270, 5);
  });
});

describe('scan to pay', () => {
  it('reads payee and amount from a UPI QR code and keeps merchant fields', () => {
    const r = parseUpiQr('upi://pay?pa=cityclinic@icici&pn=City%20Clinic&am=280&cu=INR&mc=8062&tr=ORD123')!;
    expect(r).toMatchObject({ vpa: 'cityclinic@icici', name: 'City Clinic', amount: '280.00' });
    const link = paymentLink(r, r.amount!);
    expect(link).toContain('mc=8062');
    expect(link).toContain('tr=ORD123');
    expect(link).toContain('am=280.00');
    expect(parseUpiQr('https://example.com')).toBeNull();
    expect(parseUpiQr('upi://pay?pa=bad id&am=10')).toBeNull();
    expect(parseUpiQr('upi://pay?pa=shop@ybl&pn=Shop')!.amount).toBeNull();
  });
  it('understands yes and no in English and Hindi', () => {
    expect(yesOrNo('yes please')).toBe('yes');
    expect(yesOrNo('haan ji')).toBe('yes');
    expect(yesOrNo('हाँ')).toBe('yes');
    expect(yesOrNo('no wait')).toBe('no');
    expect(yesOrNo("don't pay")).toBe('no');
    expect(yesOrNo('नहीं')).toBe('no');
    expect(yesOrNo('what')).toBeNull();
  });
  it('understands spoken amounts', () => {
    expect(spokenAmount('two hundred eighty')).toBe('280.00');
    expect(spokenAmount('rupees 1,250')).toBe('1250.00');
    expect(spokenAmount('one thousand five hundred')).toBe('1500.00');
    expect(spokenAmount('hello')).toBeNull();
  });
  it('reads the UPI app result', () => {
    expect(parseUpiResponse('txnId=AB12&responseCode=00&Status=SUCCESS&txnRef=x')).toMatchObject({ status: 'success', txnId: 'AB12' });
    expect(parseUpiResponse('Status=FAILURE').status).toBe('failure');
    expect(parseUpiResponse('').status).toBe('unknown');
  });
  it('voice routing: scan and pay, how to use', () => {
    expect(parseCommand('scan and pay')).toMatchObject({ kind: 'open', tool: 'kiosk' });
    expect(parseCommand('how do I use this app').kind).toBe('howto');
  });
});
