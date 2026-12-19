import { useSyncExternalStore } from 'react';
import { HAPTICS, HapticName, stopVibration, vibrate } from './haptics';
import { localize } from './i18n';
import { getProfile } from './profile';
import { speak, stopSpeaking } from './speech';
import { tone } from './spatial';
import { translate, vibrationPattern } from '../modules/braille/braille';

/*
 * Shared feedback engine (section 1, part 3). Every module publishes candidate events; the
 * single highest-priority event wins. Danger interrupts everything, information waits for a
 * quiet moment, and an unchanged event is never repeated. Quiet is the default.
 */

export enum Priority { INFO = 0, WARNING = 1, DANGER = 2 }

export interface FeedbackEvent {
  key: string;
  priority: Priority;
  message: string;
  risk: number;
  haptic: HapticName;
  pan?: number;
}

export interface FeedbackOutput {
  show(event: FeedbackEvent, interrupt: boolean): void;
  clear(): void;
}

export class FeedbackEngine {
  private candidates = new Map<string, FeedbackEvent[]>();
  current: FeedbackEvent | null = null;

  constructor(private outputs: FeedbackOutput[]) {}

  replace(source: string, events: FeedbackEvent[]) {
    if (events.length === 0) this.candidates.delete(source);
    else this.candidates.set(source, [...events]);
    this.update();
  }

  clear(source: string) { this.replace(source, []); }

  reset() { this.candidates.clear(); this.update(); }

  private update() {
    const previous = this.current;
    let highest: FeedbackEvent | null = null;
    for (const list of this.candidates.values()) for (const e of list) {
      if (!highest || e.priority > highest.priority || (e.priority === highest.priority && e.risk > highest.risk)) highest = e;
    }
    this.current = highest;
    if (!highest) { if (previous) this.outputs.forEach((o) => o.clear()); return; }
    if (previous && previous.key === highest.key && previous.priority === highest.priority &&
      previous.message === highest.message && previous.haptic === highest.haptic && previous.pan === highest.pan) return;
    const interrupt = highest.priority === Priority.DANGER || previous !== null;
    this.outputs.forEach((o) => o.show(highest!, interrupt));
  }
}

/* ---------------- Browser outputs ---------------- */

export interface CaptionState { event: FeedbackEvent | null; at: number }
export interface LogEntry { message: string; priority: Priority; at: number }

let caption: CaptionState = { event: null, at: 0 };
let log: LogEntry[] = [];
const captionListeners = new Set<() => void>();
function emitCaption() { captionListeners.forEach((l) => l()); }

export function useCaption(): CaptionState {
  return useSyncExternalStore((l) => { captionListeners.add(l); return () => captionListeners.delete(l); }, () => caption);
}
export function useAlertLog(): LogEntry[] {
  return useSyncExternalStore((l) => { captionListeners.add(l); return () => captionListeners.delete(l); }, () => log);
}
export function lastAlert(): LogEntry | null { return log[0] ?? null; }

const speechOutput: FeedbackOutput = {
  show(e, interrupt) {
    const p = getProfile();
    if (!p.speech) return;
    speak(localize(e.message, p.language), { interrupt });
  },
  clear() { /* let a finished sentence end naturally */ }
};

let brailleTimer: number | null = null;
const vibrationOutput: FeedbackOutput = {
  show(e) {
    const p = getProfile();
    if (!p.vibration && !p.brailleVibration) return;
    const sig = [...HAPTICS[e.haptic]];
    if (p.vibration) vibrate(sig);
    if (p.brailleVibration && e.priority >= Priority.WARNING) {
      // After the signature, spell the first word (max four letters) as Braille vibration.
      const word = e.message.replace(/[^\p{L}\p{N} ]/gu, '').split(' ')[0].slice(0, 4);
      const delay = sig.reduce((a, b) => a + b, 0) + 500;
      if (brailleTimer) clearTimeout(brailleTimer);
      brailleTimer = window.setTimeout(() => vibrate(vibrationPattern(translate(word))), delay);
    }
  },
  clear() { if (brailleTimer) clearTimeout(brailleTimer); }
};

const toneOutput: FeedbackOutput = {
  show(e) {
    const p = getProfile();
    if (!p.spatialTones || e.pan === undefined) return;
    tone(e.pan, { freq: e.priority === Priority.DANGER ? 1046 : 740, ms: e.priority === Priority.DANGER ? 260 : 140 });
  },
  clear() {}
};

const captionOutput: FeedbackOutput = {
  show(e) {
    caption = { event: e, at: Date.now() };
    log = [{ message: e.message, priority: e.priority, at: Date.now() }, ...log].slice(0, 30);
    emitCaption();
  },
  clear() { caption = { event: null, at: Date.now() }; emitCaption(); }
};

export const feedback = new FeedbackEngine([captionOutput, speechOutput, vibrationOutput, toneOutput]);

/**
 * User-requested information (answers, descriptions). It waits while a sensor warning is
 * active, so it never talks over a hazard.
 */
let pending: { text: string; timer: number } | null = null;
export function announce(text: string, opts: { haptic?: HapticName } = {}) {
  const p = getProfile();
  const go = () => {
    pending = null;
    log = [{ message: text, priority: Priority.INFO, at: Date.now() }, ...log].slice(0, 30);
    if (!feedback.current && p.captions) {
      const current = caption = { event: { key: 'reply', priority: Priority.INFO, message: text, risk: 0, haptic: 'near' }, at: Date.now() };
      setTimeout(() => {
        if (caption === current) captionOutput.clear();
      }, 4000);
    }
    emitCaption();
    if (p.vibration && opts.haptic) vibrate([...HAPTICS[opts.haptic]]);
    if (p.speech) speak(localize(text, p.language), { interrupt: true });
  };
  if (pending) clearTimeout(pending.timer);
  if (!feedback.current || feedback.current.priority === Priority.INFO) { go(); return; }
  const wait = () => {
    if (!feedback.current || feedback.current.priority === Priority.INFO) go();
    else pending = { text, timer: window.setTimeout(wait, 400) };
  };
  pending = { text, timer: window.setTimeout(wait, 400) };
}

export function repeatLast() {
  const last = log[0];
  if (last) speak(localize(last.message, getProfile().language), { interrupt: true, force: true });
}

/* --------------- Global stop (the safety layer's user-side control) --------------- */

const stopListeners = new Set<() => void>();
export function onStopAll(fn: () => void) { stopListeners.add(fn); return () => { stopListeners.delete(fn); }; }
export function stopAll() {
  stopListeners.forEach((fn) => { try { fn(); } catch { /* keep stopping others */ } });
  feedback.reset();
  captionOutput.clear();
  stopSpeaking();
  stopVibration();
  if (pending) clearTimeout(pending.timer);
  pending = null;
}
