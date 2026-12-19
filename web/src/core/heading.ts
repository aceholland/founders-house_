import { useEffect, useRef } from 'react';

/*
 * The user's heading in degrees clockwise from north: the compass (absolute device orientation)
 * while standing, and the GPS course once walking or rolling faster than 0.6 m/s.
 */

export function useHeading(active: boolean, gpsHeading: number | null, gpsSpeed: number | null) {
  const compass = useRef<number | null>(null);
  useEffect(() => {
    if (!active) return;
    const onAbs = (e: DeviceOrientationEvent) => {
      const ios = (e as any).webkitCompassHeading;
      if (typeof ios === 'number') { compass.current = ios; return; }
      if (e.absolute && e.alpha !== null) compass.current = (360 - e.alpha) % 360;
    };
    window.addEventListener('deviceorientationabsolute' as any, onAbs);
    window.addEventListener('deviceorientation', onAbs);
    return () => { window.removeEventListener('deviceorientationabsolute' as any, onAbs); window.removeEventListener('deviceorientation', onAbs); };
  }, [active]);
  return () => (gpsHeading !== null && Number.isFinite(gpsHeading) && (gpsSpeed ?? 0) > 0.6 ? gpsHeading : compass.current);
}
