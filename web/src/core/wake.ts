import { useSyncExternalStore } from 'react';
import { getProfile, updateProfile, type Profile } from './profile';
import { HAPTICS, vibrate } from './haptics';
import type { ResourceOwner } from './resources';

export type WakeState = 'off' | 'waiting' | 'ready';
export const COMMAND_WINDOW_MS = 7000;
let state:WakeState = 'off';
const listeners = new Set<()=>void>();
const subscribe = (fn:()=>void) => { listeners.add(fn); return ()=>{listeners.delete(fn);}; };
export function getWakeState() { return state; }
export function useWakeState() { return useSyncExternalStore(subscribe, getWakeState); }

type Sensitivity = Profile['wakeSensitivity'];
const strictPrefix = /^(?:hey,?\s+(?:riri|ri\s+ri)|हे,?\s+(?:रिरी|रीरी|री\s+री))(?=$|[\s,!.?।:])/iu;
const flexiblePrefix = /^(?:hey,?\s+(?:ree\s+ree|re\s+re)|riri|रीरी|रिरी)(?=$|[\s,!.?।:])/iu;
export type Confidence = number | readonly number[];

/** Only an initial, complete wake phrase counts. Guide's NamePhrase threshold
 * is applied to the prefix words when Vosk provides individual scores.
 * Platform recognizers may provide only an utterance score or no score. */
export function wakeMatch(raw:string, sensitivity:Sensitivity, confidence?:Confidence) {
  const text=raw.normalize('NFC').trim();
  const match = strictPrefix.exec(text) ?? (sensitivity==='flexible' ? flexiblePrefix.exec(text) : null);
  if (!match) return;
  const count=match[0].split(/\s+/).length;
  const minimum=sensitivity==='strict' ? 0.8 : 0.6;
  if (confidence !== undefined) {
    const scores = typeof confidence==='number' ? [confidence] : confidence.slice(0,count);
    if (typeof confidence !== 'number' && scores.length<count) return;
    if (scores.some(x=>!Number.isFinite(x) || x<minimum || x>1)) return;
  }
  // Keep punctuation inside the command. In particular do not rewrite amounts.
  return text.slice(match[0].length).replace(/^[\s,!.?।:]+/, '');
}

let resetSession: (()=>void) | undefined;
export function setWakePreferences(patch: Partial<Pick<Profile,'wakePrefix'|'wakeSensitivity'>>) {
  updateProfile(patch);
  resetSession?.();
}

/** This state belongs to the existing command microphone. It never opens
 * an input itself. Foreground dictation, Ask and captions bypass it. */
export function openWakeSession(owner:ResourceOwner) {
  let timer: ReturnType<typeof setTimeout>|undefined;
  let expires=0;
  const show = (next:WakeState) => {
    if (next===state) return;
    state=next;
    listeners.forEach(fn=>fn());
  };
  const reset = () => {
    clearTimeout(timer);
    expires=0;
    show(owner.active && getProfile().wakePrefix ? 'waiting' : 'off');
  };
  resetSession=reset;
  reset();
  if (typeof window!=='undefined') window.addEventListener?.('hashchange',reset);
  owner.cleanup(()=>{
    if (typeof window!=='undefined') window.removeEventListener?.('hashchange',reset);
    clearTimeout(timer);
    if (resetSession===reset) { resetSession=undefined; show('off'); }
  });
  return (text:string, final:boolean, speaking:boolean, confidence?:Confidence): string | undefined => {
    if (!owner.active || (typeof document!=='undefined' && document.hidden)) return;
    const p=getProfile();
    if (!p.wakePrefix) return text;
    if (!final || speaking || !text.trim()) return;
    if (expires && Date.now()>=expires) reset();
    const remainder=wakeMatch(text,p.wakeSensitivity,confidence);
    if (remainder===undefined) {
      if (!expires) return;
      reset();
      if (wakeMatch(text,p.wakeSensitivity)!==undefined) return; // low-confidence prefix
      return text;
    }
    reset();
    if (remainder) return remainder;
    expires=Date.now()+COMMAND_WINDOW_MS;
    timer=setTimeout(reset,COMMAND_WINDOW_MS);
    show('ready');
    if (p.vibration) vibrate(HAPTICS.action);
  };
}
