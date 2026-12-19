import { getProfile } from './profile';
import { getPositionOnce } from './sensors';

/*
 * Trusted-contact fallback (Be My Eyes idea, sections 2.2 and 9.2 V2): AI alone is not reliable
 * enough for medical, financial or emergency decisions, so one tap reaches a person.
 */

export function hasContact() { return getProfile().contactPhone.trim().length > 0; }

function digits(phone: string) { return phone.replace(/[^\d+]/g, ''); }

export async function helpMessage(context?: string): Promise<string> {
  const fix = await getPositionOnce();
  const where = fix ? ` My location: https://maps.google.com/?q=${fix.lat.toFixed(5)},${fix.lon.toFixed(5)}` : '';
  return `I need help.${context ? ` ${context}` : ''}${where}`;
}

export function callContact() {
  const p = getProfile();
  if (!hasContact()) return false;
  location.href = `tel:${digits(p.contactPhone)}`;
  return true;
}

export async function messageContact(context?: string, via: 'sms' | 'whatsapp' = 'sms') {
  const p = getProfile();
  if (!hasContact()) return false;
  const body = await helpMessage(context);
  const num = digits(p.contactPhone);
  location.href = via === 'whatsapp' ? `https://wa.me/${num.replace('+', '')}?text=${encodeURIComponent(body)}` : `sms:${num}?body=${encodeURIComponent(body)}`;
  return true;
}
