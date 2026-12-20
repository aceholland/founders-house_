import { ownResource } from './resources';
import { useEffect, useRef } from 'react';
import { isRehearsal } from './rehearsal';
import { yawFromOrientation } from './orientation';
import type { Fix } from './sensors';

/*
 * The user's heading in degrees clockwise from north: the compass (absolute device orientation)
 * while standing, and the GPS course once walking or rolling faster than 0.6 m/s.
 */

export function validBearing(value: number | null): value is number {
  return value !== null && Number.isFinite(value) && value >= 0 && value < 360;
}

/** Conservative thresholds for the prototype. A fix suitable for nearby
 * reports may still be too stale or imprecise for guidance. */
export function guidanceFix(fix: Fix | null, now = Date.now()): fix is Fix {
  return !!fix && Number.isFinite(fix.lat) && Math.abs(fix.lat) <= 90
    && Number.isFinite(fix.lon) && Math.abs(fix.lon) <= 180
    && Number.isFinite(fix.at) && now >= fix.at && now - fix.at <= 5000
    && Number.isFinite(fix.accuracy) && fix.accuracy > 0 && fix.accuracy <= 15;
}

export function travelCourse(fix: Fix | null, now = Date.now()): number | null {
  return guidanceFix(fix, now) && validBearing(fix.heading)
    && fix.speed !== null && Number.isFinite(fix.speed) && fix.speed > 0.6 ? fix.heading : null;
}

export type CompassReading = Pick<DeviceOrientationEvent, 'absolute' | 'alpha' | 'beta' | 'gamma'> & {
  webkitCompassHeading?: number;
  webkitCompassAccuracy?: number;
};

/** Only use north-referenced readings. A relative gyroscope yaw must never be
 * subtracted directly from a GPS course. Flat phones have no camera azimuth. */
export function cameraHeading(e: CompassReading): number | null {
  const { alpha, beta, gamma, webkitCompassAccuracy: accuracy } = e;
  if (beta === null || gamma === null || !Number.isFinite(beta) || !Number.isFinite(gamma)) return null;
  if (Math.abs(Math.cos(beta * Math.PI / 180) * Math.cos(gamma * Math.PI / 180)) > .95) return null;
  if (e.absolute && validBearing(alpha)) return yawFromOrientation(alpha, beta, gamma) % 360;
  const ios = e.webkitCompassHeading ?? null;
  if (!validBearing(ios) || (accuracy !== undefined && (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > 25))) return null;
  // On iOS this value describes the top edge, so require an upright phone.
  return beta >= 55 && beta <= 125 && Math.abs(gamma) <= 15 ? ios : null;
}

export function useCameraHeading(active: boolean) {
  const compass = useRef<{ degrees: number; at: number } | null>(null);
  useEffect(() => {
    if (!active||isRehearsal()) return;
    const owner = ownResource('motion');
    if (!owner.active) return;
    const onAbs = (e: CompassReading) => {
      if (!e.absolute && e.webkitCompassHeading === undefined) return;
      const degrees = cameraHeading(e);
      compass.current = degrees === null ? null : { degrees, at: performance.now() };
    };
    window.addEventListener('deviceorientationabsolute' as any, onAbs);
    window.addEventListener('deviceorientation', onAbs);
    owner.cleanup(() => {
      compass.current = null;
      window.removeEventListener('deviceorientationabsolute' as any, onAbs); window.removeEventListener('deviceorientation', onAbs);
    });
    return owner.release;
  }, [active]);
  return () => active && compass.current && performance.now() - compass.current.at < 2000 ? compass.current.degrees : null;
}
