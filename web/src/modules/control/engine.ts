import { useSyncExternalStore } from 'react';
import { announce, onStopAll } from '../../core/feedback';
import { ownResource, type ResourceOwner } from '../../core/resources';
import { acquireCamera } from '../../core/camera';
import { vibrate } from '../../core/haptics';
import { faceLandmarker, videoTs } from '../../core/models';
import { navigate } from '../../core/nav';
import { GestureAction, getProfile } from '../../core/profile';

/*
 * Hands-free control (sections 4.1 and 9.4 M1), after Project Gameface: MediaPipe Face
 * Landmarker blendshapes with per-gesture thresholds and hold time, a head pointer smoothed
 * by a One Euro filter, and dwell selection. Gestures trigger the agent's own actions
 * (SOS, switch mode, back) as well as clicks. A browser can only control this web app, not
 * other apps on the phone.
 */

export class OneEuro {
  private x: number | null = null;
  private dx = 0;
  private t = 0;
  constructor(private minCutoff = 1.0, private beta = 0.004, private dCutoff = 1.0) {}
  private alpha(cutoff: number, dt: number) { const tau = 1 / (2 * Math.PI * cutoff); return 1 / (1 + tau / dt); }
  filter(value: number, tMs: number) {
    if (this.x === null) { this.x = value; this.t = tMs; return value; }
    const dt = Math.max(1e-3, (tMs - this.t) / 1000);
    this.t = tMs;
    const d = (value - this.x) / dt;
    this.dx += this.alpha(this.dCutoff, dt) * (d - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += this.alpha(cutoff, dt) * (value - this.x);
    return this.x;
  }
  reset() { this.x = null; this.dx = 0; }
}

/** Trigger above theta_high after holding; release below theta_low (hysteresis). */
export class GestureGate {
  private since: number | null = null;
  private latched = false;
  update(value: number, high: number, holdMs: number, now: number): boolean {
    const low = high * 0.6;
    if (this.latched) { if (value < low) { this.latched = false; this.since = null; } return false; }
    if (value >= high) {
      if (this.since === null) this.since = now;
      if (now - this.since >= holdMs) { this.latched = true; return true; }
    } else this.since = null;
    return false;
  }
  reset() { this.since = null; this.latched = false; }
  progress(value: number, high: number, holdMs: number, now: number) {
    if (this.latched || this.since === null || value < high) return 0;
    return Math.min(1, (now - this.since) / holdMs);
  }
}

export type GestureName = 'smile' | 'brows' | 'mouth';

export interface ControlState {
  running: boolean;
  loading: boolean;
  error: string | null;
  pointer: boolean;
  cursor: { x: number; y: number } | null;
  dwell: number; // 0..1
  values: Record<GestureName, number>;
  hold: Record<GestureName, number>;
  last: string | null;
  faceSeen: boolean;
}

let state: ControlState = {
  running: false, loading: false, error: null, pointer: true, cursor: null, dwell: 0,
  values: { smile: 0, brows: 0, mouth: 0 }, hold: { smile: 0, brows: 0, mouth: 0 }, last: null, faceSeen: false
};
const listeners = new Set<() => void>();
function set(patch: Partial<ControlState>) { state = { ...state, ...patch }; listeners.forEach((l) => l()); }
export function useControl(): ControlState {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => state);
}

let video: HTMLVideoElement | null = null;
let session: ResourceOwner | null = null;
let calibrationTimer: number;
function clearGestures() {
  dwellAnchor = null;
  dwellDone = false;
  Object.values(gates).forEach(gate => gate.reset());
}
let raf = 0;
let neutral: { x: number; y: number } | null = null;
let baseline: Record<GestureName, number> = { smile: 0, brows: 0, mouth: 0 };
const fx = new OneEuro();
const fy = new OneEuro();
const gates: Record<GestureName, GestureGate> = { smile: new GestureGate(), brows: new GestureGate(), mouth: new GestureGate() };
let dwellAnchor: { x: number; y: number; since: number; target: Element | null } | null = null;
let dwellDone = false;
let calibrateNext = false;
let lastFrame = 0;

const GAIN = 3.2;

function clickableAt(x: number, y: number): HTMLElement | null {
  const el = document.elementFromPoint(x, y);
  return (el?.closest('button, a, summary, input, select, textarea, [role="button"], [role="switch"], label') as HTMLElement | null) ?? null;
}

export function runAction(action: GestureAction, source: string) {
  set({ last: `${source}: ${action}` });
  vibrate([60]);
  switch (action) {
    case 'click': {
      const c = state.cursor;
      const el = c ? clickableAt(c.x, c.y) : null;
      if (el) { el.focus(); el.click(); }
      else announce('Nothing to select under the pointer.');
      break;
    }
    case 'back': history.back(); break;
    case 'home': navigate('/'); break;
    case 'scroll': window.scrollBy({ top: window.innerHeight * 0.6, behavior: 'smooth' }); break;
    case 'sos': window.dispatchEvent(new CustomEvent('guide:sos')); break;
    case 'guide': navigate('/guide'); break;
    case 'sound': navigate('/sound'); break;
    default: break;
  }
}

function score(categories: { categoryName: string; score: number }[], names: string[]) {
  let s = 0;
  for (const n of names) s += categories.find((c) => c.categoryName === n)?.score ?? 0;
  return s / names.length;
}

function loop() {
  const owner = session;
  if (!owner?.active) return;
  raf = requestAnimationFrame(loop);
  void track().catch(() => {
    if (!owner.active) return;
    owner.release();
    set({error:'Head tracking stopped. Use touch or a switch, or calibrate again.'});
  });
}

async function track() {
  if (!video || video.readyState < 2) return;
  const now = performance.now();
  if (now - lastFrame < 33) return;
  lastFrame = now;
  const active = session;
  const lm = await faceLandmarker();
  if (session !== active || !state.running || !video) return;
  const res = lm.detectForVideo(video, videoTs());
  const face = res.faceLandmarks?.[0];
  const cats = res.faceBlendshapes?.[0]?.categories ?? [];
  if (!face) { clearGestures(); set({ faceSeen: false, cursor:null, dwell: 0 }); return; }
  const p = getProfile();
  const raw: Record<GestureName, number> = {
    smile: score(cats, ['mouthSmileLeft', 'mouthSmileRight']),
    brows: score(cats, ['browInnerUp', 'browOuterUpLeft', 'browOuterUpRight']),
    mouth: score(cats, ['jawOpen'])
  };
  const nose = face[1];
  if (calibrateNext || !neutral) {
    clearTimeout(calibrationTimer);
    clearGestures();
    neutral = { x: nose.x, y: nose.y };
    baseline = { ...raw };
    calibrateNext = false;
    fx.reset(); fy.reset();
  }
  const values = {
    smile: Math.max(0, raw.smile - baseline.smile * 0.8),
    brows: Math.max(0, raw.brows - baseline.brows * 0.8),
    mouth: Math.max(0, raw.mouth - baseline.mouth * 0.8)
  };
  // Mirror x for the front camera so moving the head right moves the pointer right.
  const W = window.innerWidth, H = window.innerHeight;
  const x = Math.min(W - 4, Math.max(4, fx.filter(W / 2 + (neutral.x - nose.x) * GAIN * W, now)));
  const y = Math.min(H - 4, Math.max(4, fy.filter(H / 2 + (nose.y - neutral.y) * GAIN * 1.4 * H, now)));
  const cursor = state.pointer ? { x, y } : null;

  const hold: Record<GestureName, number> = { smile: 0, brows: 0, mouth: 0 };
  const map: Record<GestureName, GestureAction> = { smile: p.smile, brows: p.brows, mouth: p.mouth };
  let action: GestureName | null = null;
  for (const g of Object.keys(map) as GestureName[]) {
    const high = Math.max(0.15, Math.min(0.9, p.gestureSize));
    if (gates[g].update(values[g], high, p.holdMs, now) && map[g] !== 'none' && !action) action = g;
    hold[g] = gates[g].progress(values[g], high, p.holdMs, now);
  }
  if (action) {
    set({ cursor, values, hold, dwell: 0, faceSeen:true });
    dwellDone = true;
    runAction(map[action], action);
    return;
  }

  // Dwell selection: rest the pointer on a control for the dwell time.
  let dwell = 0;
  if (cursor) {
    const target = clickableAt(cursor.x, cursor.y);
    if (!dwellAnchor || Math.hypot(cursor.x - dwellAnchor.x, cursor.y - dwellAnchor.y) > 36 || target !== dwellAnchor.target) {
      const previous = dwellAnchor;
      dwellAnchor = { x: cursor.x, y: cursor.y, since: now, target };
      // A panel appearing under a stationary pointer cannot receive a second click.
      dwellDone = dwellDone && !!previous && Math.hypot(cursor.x - previous.x, cursor.y - previous.y) <= 36;
    } else if (target && !dwellDone) {
      dwell = Math.min(1, (now - dwellAnchor.since) / p.dwellMs);
      if (dwell >= 1) { dwellDone = true; vibrate([40]); (target as HTMLElement).focus(); (target as HTMLElement).click(); set({ last: 'dwell: click' }); dwell = 0; }
    }
  }
  if (active?.active) set({ cursor, values, hold, dwell, faceSeen: true });
}

export async function startControl() {
  if (session) return;
  const input = ownResource('pointer', {crossRoute:true,exclusive:true});
  if (!input.active) return;
  session = input;
  input.cleanup(() => {
    clearTimeout(calibrationTimer);
    cancelAnimationFrame(raf);
    if (video) { video.pause(); video.srcObject = null; }
    video = null; session = null; neutral = null; clearGestures();
    set({running:false, loading:false, cursor:null, dwell:0, faceSeen:false});
  });
  set({ loading:true, error:null });
  try {
    if (location.protocol === 'file:') throw new Error('No model pack');
    const stream = await acquireCamera(input,'user');
    if (!input.active || !stream) return;
    video = document.createElement('video');
    video.muted = true; video.playsInline = true; video.srcObject = stream;
    await video.play();
    if (!input.active) return;
    await faceLandmarker();
    if (!input.active) return;
    set({running:true, loading:false});
    calibrationTimer = window.setTimeout(() => {
      if (input.active && !neutral) {
        input.release();
        set({error:'No face detected. Use touch or a switch, or try again in better light.'});
      }
    }, 10000);
    raf = requestAnimationFrame(loop);
    announce('Hands-free control on. Keep a neutral face for a moment.');
  } catch (e: any) {
    if (!input.active) return;
    input.release();
    set({error:e?.name === 'NotAllowedError' ? 'Camera permission was denied.' : 'Head control unavailable. Use touch or a switch.'});
  }
}

export function stopControl() { session?.release(); }

export function recalibrate() {
  if (!state.running) return;
  clearGestures();
  calibrateNext = true;
  announce('Hold your head steady to set the centre.');
}
export function setPointer(on: boolean) { clearGestures(); set({ pointer: on, cursor: on ? state.cursor : null }); }
export function controlVideo() { return video; }

onStopAll(stopControl);
