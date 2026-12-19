import { useSyncExternalStore } from 'react';

export type Need = 'vision' | 'hearing' | 'mobility';
export type Language = 'en-IN' | 'hi-IN';
export type GestureAction = 'click' | 'back' | 'home' | 'scroll' | 'sos' | 'guide' | 'sound' | 'none';

export interface GuideAid {
  id: string;
  title: string;
  minWidthCm: number;
  maxRise: number;
  maxDrop: number;
  maxSlope: number;
  stepsAllowed: boolean;
}

/** Same clearance values as the Android GuideAid table. */
export const AIDS: GuideAid[] = [
  { id: 'foot', title: 'Walking or white cane', minWidthCm: 60, maxRise: 0.16, maxDrop: 0.2, maxSlope: 0.14, stepsAllowed: true },
  { id: 'cane', title: 'Support cane or crutches', minWidthCm: 75, maxRise: 0.11, maxDrop: 0.13, maxSlope: 0.1, stepsAllowed: true },
  { id: 'walker', title: 'Walker', minWidthCm: 80, maxRise: 0.06, maxDrop: 0.08, maxSlope: 0.06, stepsAllowed: false },
  { id: 'manual', title: 'Manual wheelchair', minWidthCm: 85, maxRise: 0.06, maxDrop: 0.08, maxSlope: 0.06, stepsAllowed: false },
  { id: 'power', title: 'Power wheelchair', minWidthCm: 90, maxRise: 0.06, maxDrop: 0.08, maxSlope: 0.08, stepsAllowed: false }
];

export interface Profile {
  onboarded: boolean;
  needs: Need[];
  language: Language;
  speech: boolean;
  vibration: boolean;
  captions: boolean;
  largeText: boolean;
  spatialTones: boolean;
  brailleVibration: boolean;
  sensitivity: number; // 0..1
  aid: string;
  widthCm: number;
  cameraHeightCm: number;
  focalScale: number; // multiplies the default focal length after a distance calibration
  wakeName: string;
  contactName: string;
  contactPhone: string;
  gestureSize: number; // 0..1 blendshape threshold
  holdMs: number;
  dwellMs: number;
  smile: GestureAction;
  brows: GestureAction;
  mouth: GestureAction;
  theme: 'light' | 'dark';
  speechRate: number;
  voiceControl: boolean;
  shakeSos: boolean;
}

export const DEFAULT_PROFILE: Profile = {
  onboarded: false,
  needs: [],
  language: 'en-IN',
  speech: true,
  vibration: true,
  captions: true,
  largeText: false,
  spatialTones: false,
  brailleVibration: false,
  sensitivity: 0.5,
  aid: 'foot',
  widthCm: 70,
  cameraHeightCm: 120,
  focalScale: 1,
  wakeName: '',
  contactName: '',
  contactPhone: '',
  gestureSize: 0.45,
  holdMs: 450,
  dwellMs: 1200,
  smile: 'click',
  brows: 'sos',
  mouth: 'back',
  theme: 'light',
  speechRate: 1,
  voiceControl: false,
  shakeSos: false
};

/** Suggested output defaults per combination of needs. The user can edit every value later. */
export function defaultsForNeeds(needs: Need[]): Partial<Profile> {
  const v = needs.includes('vision');
  const h = needs.includes('hearing');
  const m = needs.includes('mobility');
  if (v && h) return { needs, speech: false, vibration: true, captions: true, largeText: true, brailleVibration: true, spatialTones: false, voiceControl: false, shakeSos: true };
  if (v) return { needs, speech: true, vibration: true, captions: true, largeText: true, spatialTones: true, brailleVibration: false, voiceControl: true, shakeSos: true };
  if (h) return { needs, speech: false, vibration: true, captions: true, largeText: true, brailleVibration: false, spatialTones: false, voiceControl: false, shakeSos: false };
  if (m) return { needs, speech: true, vibration: true, captions: true, largeText: false, brailleVibration: false, spatialTones: false, voiceControl: true, shakeSos: false };
  return { needs, speech: true, captions: true, vibration: true, largeText: false, brailleVibration: false, voiceControl: false, spatialTones: false, shakeSos: false };
}

const KEY = 'guide.profile.v1';
let current: Profile = load();
const listeners = new Set<() => void>();

function load(): Profile {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...DEFAULT_PROFILE, ...JSON.parse(raw) };
  } catch { /* storage unavailable */ }
  return { ...DEFAULT_PROFILE };
}

export function getProfile(): Profile { return current; }

export function updateProfile(patch: Partial<Profile>) {
  current = { ...current, ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* ignore */ }
  listeners.forEach((l) => l());
}

export function resetProfile() {
  current = { ...DEFAULT_PROFILE };
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
  listeners.forEach((l) => l());
}

export function useProfile(): Profile {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => current);
}

export function aidFor(profile: Profile): GuideAid {
  return AIDS.find((a) => a.id === profile.aid) ?? AIDS[0];
}
