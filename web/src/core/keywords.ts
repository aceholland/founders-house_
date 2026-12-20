import { useEffect, useRef, useSyncExternalStore } from 'react';
import { feedback, Priority } from './feedback';
import { getProfile } from './profile';
import { ownResource, type ResourceOwner } from './resources';
import { isSpokenStop } from './router';

const storageKey = 'riri.alertWords.v1';
const subscribers = new Set<() => void>();
let saved = '';
try { saved = localStorage.getItem(storageKey)?.slice(0, 400) ?? ''; } catch { /* Session only. */ }

export function setAlertWords(value: string) {
  saved = value.slice(0, 400);
  try {
    if (saved) localStorage.setItem(storageKey, saved);
    else localStorage.removeItem(storageKey);
  } catch { /* The setting still works during this session. */ }
  subscribers.forEach(fn => fn());
}
export function useAlertWords() {
  return useSyncExternalStore(fn => { subscribers.add(fn); return () => subscribers.delete(fn); }, () => saved);
}

function fold(s: string) {
  return s.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()
    .replace(/(?:^| )s o s(?= |$)/g, ' sos').trim();
}
export function containsName(text: string, name: string) {
  const phrase = fold(name);
  return phrase.length >= 2 && (' ' + fold(text) + ' ').includes(' ' + phrase + ' ');
}

export function alertWords(input: string) {
  const unique = new Map<string, string>();
  for (const term of input.split(/[,;\n]/)) {
    const label = term.trim();
    const key = fold(label);
    if (key.length >= 2 && label.length <= 40 && !isSpokenStop(label) && !unique.has(key)) unique.set(key, label);
  }
  return Array.from(unique.values()).slice(0, 10);
}

export function matchAlertWord(text: string, name: string, input: string) {
  const words = alertWords(input);
  const sos = words.some(w => fold(w) === 'sos') && containsName(text, 'sos');
  if (sos) return { message: 'Heard SOS', haptic: 'custom' as const };
  if (containsName(text, name)) return { message: 'Someone said your name', haptic:'name' as const };
  const term = words.find(w => containsName(text, w));
  if (term) return { message: 'Heard “' + term + '”', haptic:'custom' as const };
}

/** Only feed final recognition results. A match is local feedback, never an
 * emergency command. Changes to the settings take effect without reopening STT. */
export function useKeywordAlerts(source: string) {
  const owner = useRef<ResourceOwner | null>(null);
  const last = useRef('');
  const clear = () => {
    owner.current?.release();
    owner.current = null;
    last.current = '';
  };
  useEffect(() => clear, []);
  const check = (text: string) => {
    const hit = matchAlertWord(text, getProfile().wakeName, saved);
    if (!hit || (owner.current?.active && last.current === hit.message)) return;
    clear();
    const alert = owner.current = ownResource('spoken word alert');
    if (!alert.active) return;
    last.current = hit.message;
    const timer = window.setTimeout(alert.release, 4000);
    alert.cleanup(() => { clearTimeout(timer); feedback.clear(source); });
    feedback.replace(source, [{ ...hit, key: source, priority: Priority.WARNING, risk: 0.8 }]);
    return hit.message;
  };
  return { check, clear };
}
