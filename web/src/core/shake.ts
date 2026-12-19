import { getProfile } from './profile';
import { vibrate } from './haptics';

/* Shake the phone firmly three times within 1.5 s to open Help (SOS). */
let last: number[] = [];
let cooldown = 0;
function onMotion(e: DeviceMotionEvent) {
  if (!getProfile().shakeSos) return;
  const a = e.accelerationIncludingGravity;
  if (!a || a.x === null || a.y === null || a.z === null) return;
  const mag = Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
  const now = Date.now();
  if (now < cooldown || Math.abs(mag - 9.81) < 14) return;
  if (last.length && now - last[last.length - 1] < 250) return; // one peak per shake
  last = [...last.filter((t) => now - t < 1500), now];
  if (last.length >= 3) {
    last = [];
    cooldown = now + 5000;
    vibrate([400, 100, 400]);
    window.dispatchEvent(new CustomEvent('guide:sos'));
  }
}
let installed = false;
export function installShakeSos() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('devicemotion', onMotion);
}
