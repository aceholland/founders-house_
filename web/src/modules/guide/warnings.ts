import { FeedbackEvent, Priority } from '../../core/feedback';
import type { Fix } from '../../core/sensors';
import { isConfirmed, isFresh, Pin, PIN_LABEL } from '../routes/pins';

export function usableFix(fix: Fix | null, now = Date.now()): fix is Fix {
  return !!fix && Number.isFinite(fix.lat) && Math.abs(fix.lat) <= 90 && Number.isFinite(fix.lon) && Math.abs(fix.lon) <= 180
    && Number.isFinite(fix.accuracy) && fix.accuracy > 0 && fix.accuracy < 40 && fix.at <= now && now - fix.at <= 15_000;
}

export function reportWarning(pin: Pin, distance: number): FeedbackEvent | null {
  if (!isFresh(pin) || !Number.isFinite(distance) || distance > 30) return null;
  const band = Math.max(5, Math.round(distance / 5) * 5);
  const source = isConfirmed(pin) ? 'Multiple reports' : 'Unverified report';
  return {
    key: `pin-${pin.id}-${band}`, priority: Priority.WARNING,
    risk: 0.3, haptic: 'distant',
    message: `${source}. ${PIN_LABEL[pin.kind]} nearby, about ${band} metres.`
  };
}

export const limitedVisibility: FeedbackEvent = {
  key: 'limited-visibility', priority: Priority.WARNING, risk: .1,
  message: 'Camera visibility limited. Check the light and lens. Use your usual mobility aid.', haptic: 'distant'
};

export function poorLight(frame: Uint8ClampedArray): boolean {
  let visible = 0;
  for (let i = 0; i < frame.length; i += 4) {
    const level = .21 * frame[i] + .72 * frame[i + 1] + .07 * frame[i + 2];
    if (level > 28 && level < 247) visible++;
  }
  return visible < frame.length / 40;
}
