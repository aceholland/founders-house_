import { useSyncExternalStore } from 'react';
import { isRehearsal, onRehearsalChange } from './rehearsal';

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
  shortcuts: string[];
  contrast: boolean;
  reducedMotion: boolean;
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
  offlineSpeech: boolean;
  describeChanges: boolean;
  readSteadyPrint: boolean;
  wakePrefix: boolean;
  wakeSensitivity: 'strict' | 'flexible';
  englishVoice: string;
  hindiVoice: string;
  shakeSos: boolean;
}

export const DEFAULT_PROFILE: Profile = {
  onboarded: false,
  shortcuts: [],
  contrast: false,
  reducedMotion: false,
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
  offlineSpeech: false,
  describeChanges: true,
  readSteadyPrint: true,
  wakePrefix: false,
  wakeSensitivity: 'strict',
  englishVoice: '',
  hindiVoice: '',
  shakeSos: false
};

/** Suggested output defaults per combination of needs. The user can edit every value later. */
export function defaultsForNeeds(needs: Need[]): Partial<Profile> {
  const v = needs.includes('vision');
  const h = needs.includes('hearing');
  const m = needs.includes('mobility');
  return {
    needs, speech: !h, vibration: true, captions: true, largeText: v || h,
    spatialTones: v && !h, brailleVibration: v && h,
    ...(m ? { aid: 'manual', widthCm: 85 } : {}),
    shortcuts: []
  };
}

const KEY = 'riri.profile.v1';
const listeners = new Set<() => void>();

export function migrateProfile(input: unknown): Profile {
  const result = { ...DEFAULT_PROFILE };
  if (!input || typeof input !== 'object') return result;
  const raw = input as Record<string, unknown>;
  const out = result as unknown as Record<string, unknown>;
  for (const key of Object.keys(result)) {
    if (typeof out[key] === 'boolean' && typeof raw[key] === 'boolean') out[key] = raw[key];
  }
  for (const key of ['wakeName','contactName','contactPhone']) {
    if (typeof raw[key] === 'string') out[key] = raw[key].slice(0,80);
  }
  for (const [key, low, high] of [
    ['sensitivity',0,1], ['widthCm',50,130], ['cameraHeightCm',60,170],
    ['focalScale',0.6,1.6], ['gestureSize',0.15,0.85], ['holdMs',150,1500],
    ['dwellMs',500,3000], ['speechRate',0.6,1.6]
  ] as const) {
    const n = raw[key];
    if (typeof n === 'number' && Number.isFinite(n)) out[key] = Math.max(low,Math.min(n,high));
  }
  if (raw.theme === 'dark') result.theme = 'dark';
  if (raw.language === 'hi-IN') result.language = 'hi-IN';
  if (raw.wakeSensitivity === 'flexible') result.wakeSensitivity = 'flexible';
  for (const field of ['englishVoice','hindiVoice'] as const) {
    const uri = raw[field];
    if (typeof uri === 'string' && uri.length <= 512) result[field] = uri;
  }
  result.aid = AIDS.find(a => a.id === raw.aid)?.id ?? 'foot';
  if (Array.isArray(raw.needs)) result.needs = [...new Set<Need>(raw.needs.filter(n => ['vision','hearing','mobility'].includes(n)))];
  if (Array.isArray(raw.shortcuts)) result.shortcuts = raw.shortcuts.filter(x => typeof x === 'string').slice(0,3);
  for (const key of ['smile','brows','mouth']) {
    if (['click','back','home','scroll','sos','guide','sound','none'].includes(String(raw[key])) && typeof raw[key] === 'string') out[key] = raw[key];
  }
  // A preference from a previous session never grants microphone or motion access.
  result.voiceControl = false;
  result.shakeSos = false;
  return result;
}

function load(): Profile {
  try {
    const raw = localStorage.getItem(KEY) ?? localStorage.getItem('guide.profile.v1');
    if (raw) return migrateProfile(JSON.parse(raw));
  } catch { /* fall back to a fresh, sensor-free session */ }
  return { ...DEFAULT_PROFILE };
}
let current: Profile = load();
// Camera exercises must not recalibrate the user's camera or change their
// walking preferences. Safety controls and voice opt-outs still take effect.
const cameraPrefs=(p:Profile)=>({
  cameraHeightCm:p.cameraHeightCm,focalScale:p.focalScale,sensitivity:p.sensitivity,
  spatialTones:p.spatialTones,readSteadyPrint:p.readSteadyPrint,describeChanges:p.describeChanges
});
let preserved=isRehearsal()?cameraPrefs(current):null;
onRehearsalChange(()=>{
  if(isRehearsal()){preserved=cameraPrefs(current);return;}
  if(!preserved)return;
  current={...current,...preserved};preserved=null;
  listeners.forEach(fn=>fn());
});

export function getProfile(): Profile { return current; }

export function updateProfile(patch: Partial<Profile>) {
  current = { ...current, ...patch };
  try { localStorage.setItem(KEY, JSON.stringify({...current,...preserved})); } catch { /* ignore */ }
  listeners.forEach((l) => l());
}

export function resetProfile() {
  current = { ...DEFAULT_PROFILE };
  preserved=isRehearsal()?cameraPrefs(current):null;
  try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* ignore */ }
  listeners.forEach((l) => l());
}

export function useProfile(): Profile {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => current);
}

export function aidFor(profile: Profile): GuideAid {
  return AIDS.find((a) => a.id === profile.aid) ?? AIDS[0];
}
