import { useSyncExternalStore } from 'react';
import { getProfile } from './profile';
import { onStopAll } from './feedback';

// Contest only. Drafts stay in memory and never open an external application.
export interface ContactDraft {
  via: 'call' | 'sms' | 'whatsapp';
  recipient: string;
  body: string;
}

let draft: ContactDraft | null = null;
const listeners = new Set<() => void>();

export function useContactDraft() {
  return useSyncExternalStore(fn => { listeners.add(fn); return () => listeners.delete(fn); }, () => draft);
}

export function clearContactDraft() {
  draft = null;
  listeners.forEach(fn => fn());
}
onStopAll(clearContactDraft);

export function hasContact() { return getProfile().contactPhone.trim().length > 0; }

function prepare(via: ContactDraft['via'], body: string) {
  const p = getProfile();
  draft = { via, recipient: p.contactName.trim() || p.contactPhone.trim(), body };
  listeners.forEach(fn => fn());
  window.dispatchEvent(new CustomEvent('guide:sos'));
}

export function callContact() {
  prepare('call', 'Call request only. No call has been placed.');
}

export function messageContact(context?: string, via: 'sms' | 'whatsapp' = 'sms') {
  prepare(via, ['I need help.', context?.trim()].filter(Boolean).join(' '));
}
