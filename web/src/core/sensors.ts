import { useEffect, useRef, useState } from 'react';
import { ownResource } from './resources';
import { isRehearsal } from './rehearsal';

/** iOS needs an explicit permission request (from a tap) before motion events arrive. */
export async function requestMotionPermission(): Promise<boolean> {
  if(isRehearsal())return false;
  const D = (window as any).DeviceOrientationEvent;
  const M = (window as any).DeviceMotionEvent;
  const owner = ownResource('motion');
  try {
    if (!owner.active) return false;
    if (D?.requestPermission) { if ((await D.requestPermission()) !== 'granted') return false; }
    if (!owner.active) return false;
    if (M?.requestPermission) { if ((await M.requestPermission()) !== 'granted') return false; }
    return owner.active;
  } catch { return false; }
  finally { owner.release(); }
}

/** Latest device tilt (beta, degrees). Kept in a ref so the camera loop can read it cheaply. */
export function useTilt(active: boolean) {
  const beta = useRef<number | null>(null);
  useEffect(() => {
    if (!active||isRehearsal()) return;
    const on = (e: DeviceOrientationEvent) => { if (e.beta !== null) beta.current = e.beta; };
    const owner = ownResource('motion');
    if (owner.active) window.addEventListener('deviceorientation', on);
    owner.cleanup(() => { window.removeEventListener('deviceorientation', on); beta.current = null; });
    return owner.release;
  }, [active]);
  return beta;
}

export interface Fix { lat: number; lon: number; accuracy: number; heading: number | null; speed: number | null; at: number }

export function watchLocation(onFix: (fix: Fix | null) => void, onError: (message: string) => void, once = false) {
  if(isRehearsal()){onFix(null);onError('Location is off for practice scenes.');return ()=>{};}
  const owner = ownResource('location');
  owner.cleanup(() => onFix(null));
  if (!owner.active) return owner.release;
  if (!navigator.geolocation) {
    onError('Location is not available in this browser.');
    owner.release();
    return owner.release;
  }
  try {
    const id = navigator.geolocation.watchPosition(
      p => {
        if (!owner.active) return;
        onFix({ lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy,
          heading: p.coords.heading, speed: p.coords.speed, at: p.timestamp });
        if (once) owner.release();
      },
      e => {
        if (!owner.active) return;
        onFix(null);
        onError(e.code === 1 ? 'Location permission was denied.' : 'Waiting for a location fix…');
        if (once || e.code === 1) owner.release();
      },
      { enableHighAccuracy: true, maximumAge: 2000, timeout: once ? 12000 : 20000 }
    );
    owner.cleanup(() => navigator.geolocation.clearWatch(id));
  } catch {
    if (owner.active) onError('Location could not start.');
    owner.release();
  }
  return owner.release;
}

export function useGeolocation(active: boolean) {
  const [fix, setFix] = useState<Fix | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setError(null);
    if (active) return watchLocation(current => { setFix(current); if (current) setError(null); }, setError);
  }, [active]);
  return { fix: active ? fix : null, error: active ? error : null };
}

export function getPositionOnce(): Promise<Fix | null> {
  return new Promise(resolve => watchLocation(resolve, () => resolve(null), true));
}
