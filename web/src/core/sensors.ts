import { useEffect, useRef, useState } from 'react';
import { onStopAll } from './feedback';

/** iOS needs an explicit permission request (from a tap) before motion events arrive. */
export async function requestMotionPermission(): Promise<boolean> {
  const D = (window as any).DeviceOrientationEvent;
  const M = (window as any).DeviceMotionEvent;
  try {
    if (D?.requestPermission) { if ((await D.requestPermission()) !== 'granted') return false; }
    if (M?.requestPermission) { if ((await M.requestPermission()) !== 'granted') return false; }
  } catch { return false; }
  return true;
}

/** Latest device tilt (beta, degrees). Kept in a ref so the camera loop can read it cheaply. */
export function useTilt(active: boolean) {
  const beta = useRef<number | null>(null);
  useEffect(() => {
    if (!active) return;
    const on = (e: DeviceOrientationEvent) => { if (e.beta !== null) beta.current = e.beta; };
    window.addEventListener('deviceorientation', on);
    return () => window.removeEventListener('deviceorientation', on);
  }, [active]);
  return beta;
}

export interface Fix { lat: number; lon: number; accuracy: number; heading: number | null; speed: number | null; at: number }

export function useGeolocation(active: boolean) {
  const [fix, setFix] = useState<Fix | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!active) return;
    if (!navigator.geolocation) { setError('Location is not available in this browser.'); return; }
    const id = navigator.geolocation.watchPosition(
      (p) => { setError(null); setFix({ lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy, heading: p.coords.heading, speed: p.coords.speed, at: p.timestamp }); },
      (e) => setError(e.code === 1 ? 'Location permission was denied.' : 'Waiting for a location fix…'),
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 }
    );
    const off = onStopAll(() => navigator.geolocation.clearWatch(id));
    return () => { navigator.geolocation.clearWatch(id); off(); };
  }, [active]);
  return { fix, error };
}

export function getPositionOnce(): Promise<Fix | null> {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy, heading: p.coords.heading, speed: p.coords.speed, at: p.timestamp }),
      () => resolve(null), { enableHighAccuracy: true, timeout: 12000, maximumAge: 5000 });
  });
}
