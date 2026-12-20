import { ownResource } from './resources';
import { useEffect, useRef } from 'react';
import { isRehearsal } from './rehearsal';

/*
 * Device yaw for the vision layer. Uses the full orientation (alpha, beta, gamma) to compute a
 * heading that stays correct while the phone is held upright, and the gyroscope rotation rate to
 * notice fast turns of the head or phone.
 */

/** W3C compass-heading formula: heading of the device's back camera, degrees clockwise. */
export function yawFromOrientation(alpha: number, beta: number, gamma: number): number {
  const d = Math.PI / 180;
  const a = alpha * d, b = beta * d, g = gamma * d;
  const cA = Math.cos(a), sA = Math.sin(a), sB = Math.sin(b), cG = Math.cos(g), sG = Math.sin(g);
  const rA = -cA * sG - sA * sB * cG;
  const rB = -sA * sG + cA * sB * cG;
  let h = Math.atan2(rA, rB) / d;
  if (h < 0) h += 360;
  return h;
}

export interface YawState { yaw: number | null; rate: number; turning: boolean }

export function useYaw(active: boolean) {
  const state = useRef<YawState>({ yaw: null, rate: 0, turning: false });
  useEffect(() => {
    if (!active||isRehearsal()) return;
    const owner = ownResource('motion');
    if (!owner.active) return;
    let calmSince = 0;
    const onOri = (e: DeviceOrientationEvent) => {
      if (e.alpha === null || e.beta === null || e.gamma === null) return;
      state.current.yaw = yawFromOrientation(e.alpha, e.beta, e.gamma);
    };
    const onMotion = (e: DeviceMotionEvent) => {
      const r = e.rotationRate;
      if (!r) return;
      const rate = Math.hypot(r.alpha ?? 0, r.beta ?? 0, r.gamma ?? 0);
      state.current.rate = rate;
      const now = performance.now();
      if (rate > 90) { state.current.turning = true; calmSince = 0; }
      else if (rate < 30) {
        if (!calmSince) calmSince = now;
        if (now - calmSince > 300) state.current.turning = false;
      }
    };
    window.addEventListener('deviceorientation', onOri);
    window.addEventListener('devicemotion', onMotion);
    owner.cleanup(() => {
      state.current = { yaw: null, rate: 0, turning: false };
      window.removeEventListener('deviceorientation', onOri); window.removeEventListener('devicemotion', onMotion);
    });
    return owner.release;
  }, [active]);
  return state;
}
