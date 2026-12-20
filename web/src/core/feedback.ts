import { releaseResources } from './resources';
import { cancelTask, pauseTask } from './task';
import { useSyncExternalStore } from 'react';
import { HAPTICS, HapticName, stopVibration, vibrate } from './haptics';
import { localize } from './i18n';
import { getProfile } from './profile';
import { speak, stopSpeaking } from './speech';
import { stopTones, tone } from './spatial';
import { translate, vibrationPattern } from '../modules/braille/braille';
import { forgetSignals } from './context5';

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

// A short tracking dropout may clear the banner and immediately restore it.
// Let the new banner and tactile cue through, without restarting the same sentence.
export class SpeechCadence {
  private last = new Map<string,number>();
  allow(e:FeedbackEvent,now:number) {
    if(e.priority===Priority.DANGER){this.clear();return true;}
    for(const [key,t] of this.last)if(now-t>=4000||now<t)this.last.delete(key);
    const signature=JSON.stringify([e.key,e.priority,e.message,e.haptic,e.pan]);
    if(this.last.has(signature))return false;
    this.last.set(signature,now);
    return true;
  }
  clear(){this.last.clear();}
}
const cadence=new SpeechCadence();
const speechOutput: FeedbackOutput = {
  show(e, interrupt) {
    const p = getProfile();
    if (!p.speech || !cadence.allow(e,performance.now())) return;
    speak(localize(e.message, p.language), { interrupt });
  },
  clear() { stopSpeaking(); }
};

let brailleTimer: number | null = null;
const vibrationOutput: FeedbackOutput = {
  show(e) {
    vibrationOutput.clear();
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
  clear() {
    if (brailleTimer !== null) clearTimeout(brailleTimer);
    brailleTimer = null;
    stopVibration();
  }
};

const toneOutput: FeedbackOutput = {
  show(e) {
    stopTones();
    const p = getProfile();
    if (!p.spatialTones || e.pan === undefined) return;
    tone(e.pan, { freq: e.priority === Priority.DANGER ? 1046 : 740, ms: e.priority === Priority.DANGER ? 260 : 140 });
  },
  clear: stopTones
};

const captionOutput: FeedbackOutput = {
  show(e) {
    if (e.priority === Priority.DANGER) {
      cancelTask();
      if(pending)clearTimeout(pending.timer);
      pending=null;
      stopSpeaking();
    }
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
    emitCaption();
    if (p.vibration && opts.haptic) vibrate([...HAPTICS[opts.haptic]]);
    if (p.speech) speak(localize(text, p.language), { interrupt: true });
  };
  if (pending) clearTimeout(pending.timer);
  if (!feedback.current || feedback.current.priority === Priority.INFO) { go(); return; }
  const queuedAt=Date.now();
  const wait = () => {
    if(Date.now()-queuedAt>3500 || feedback.current?.priority===Priority.DANGER){pending=null;return;}
    if (!feedback.current || feedback.current.priority === Priority.INFO) go();
    else pending = { text, timer: window.setTimeout(wait, 400) };
  };
  pending = { text, timer: window.setTimeout(wait, 400) };
}

export function repeatLast() {
  const last = feedback.current ?? log[0];
  if (last) speak(localize(last.message, getProfile().language), { interrupt: true, force: true });
}

/* --------------- Global stop (the safety layer's user-side control) --------------- */

const stopListeners = new Set<() => void>();
export function onStopAll(fn: () => void) { stopListeners.add(fn); return () => { stopListeners.delete(fn); }; }
function releaseOutputs() {
  cadence.clear();
  forgetSignals();
  if (pending) clearTimeout(pending.timer);
  pending = null;
  feedback.reset();
  stopSpeaking();
  stopVibration();
  stopTones();
  if (typeof document !== 'undefined') {
    document.querySelectorAll<HTMLMediaElement>('video, audio').forEach(media => {
      try { media.pause(); } catch { /* Unsupported media element */ }
    });
  }
}

function stopInputs() {
  for (const fn of [...stopListeners]) {
    try { fn(); } catch { /* Another owner must still be able to stop. */ }
  }
  releaseResources();
  releaseOutputs();
}

export function stopAll() {
  cancelTask();
  stopInputs();
}

export function pauseAll() {
  pauseTask();
  stopInputs();
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  // Capture runs before the route renders and acquires new resources.
  window.addEventListener('hashchange', () => {
    cancelTask();
    releaseResources('route');
    releaseOutputs();
  }, true);
  window.addEventListener('pagehide', stopAll);
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopAll(); });
}
