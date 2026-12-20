import { registerPlugin } from '@capacitor/core';
import jsQR from 'jsqr';
import { isNative } from '../../core/speech';

/*
 * Scan-to-pay. A UPI QR code holds a upi://pay link (payee VPA, name, and often the amount).
 * Guide reads it out and asks "Are you ready to pay ₹280?". Only after a spoken "yes" does it
 * open the user's UPI app with the details filled in. The UPI PIN is always typed by the user in
 * the UPI app's secure screen; Guide never sees, stores or enters it (NPCI rules).
 */

export interface UpiRequest { vpa: string; name: string; amount: string | null; note: string; raw: string }

export function parseUpiQr(text: string): UpiRequest | null {
  const t = text.trim();
  if (!/^upi:\/\/pay\?/i.test(t)) return null;
  const q = new URLSearchParams(t.slice(t.indexOf('?') + 1));
  const vpa = (q.get('pa') ?? '').trim();
  if (!/^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z][a-zA-Z0-9]{1,64}$/.test(vpa)) return null;
  const am = q.get('am');
  const amount = am && /^\d+(\.\d{1,2})?$/.test(am) && Number(am) > 0 ? Number(am).toFixed(2) : null;
  return { vpa, name: (q.get('pn') ?? '').trim() || vpa, amount, note: (q.get('tn') ?? '').trim(), raw: t };
}

/** Builds the payment link, keeping merchant fields from the QR (mc, tr, mode, ...) when present. */
export function paymentLink(req: UpiRequest, amount: string): string {
  const q = new URLSearchParams(req.raw.slice(req.raw.indexOf('?') + 1));
  q.set('pa', req.vpa);
  q.set('pn', req.name);
  q.set('am', Number(amount).toFixed(2));
  q.set('cu', 'INR');
  return `upi://pay?${q.toString()}`;
}

const YES = /\b(yes|yeah|yep|haan|han|ha|ji|haan ji|confirm|pay|ok|okay|sure)\b|हाँ|हां|जी/;
const NO = /\b(no|nope|nahi|nahin|cancel|stop|wait|don'?t)\b|नहीं|ना|रुको/;
export function yesOrNo(text: string): 'yes' | 'no' | null {
  const t = text.toLowerCase();
  if (NO.test(t)) return 'no';
  if (YES.test(t)) return 'yes';
  return null;
}

/** Spoken amount from text like "two hundred eighty" or "280". */
export function spokenAmount(text: string): string | null {
  const digits = text.replace(/,/g, '').match(/\d+(\.\d{1,2})?/);
  if (digits) return Number(digits[0]).toFixed(2);
  const W: Record<string, number> = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
  let total = 0, cur = 0, seen = false;
  for (const w of text.toLowerCase().split(/[\s-]+/)) {
    if (w in W) { cur += W[w]; seen = true; }
    else if (w === 'hundred') { cur = (cur || 1) * 100; seen = true; }
    else if (w === 'thousand') { total += (cur || 1) * 1000; cur = 0; seen = true; }
  }
  return seen && total + cur > 0 ? (total + cur).toFixed(2) : null;
}

/* ---------------- QR decoding (BarcodeDetector when available, otherwise jsQR) ---------------- */

let detector: any = null;
export async function decodeQr(video: HTMLVideoElement): Promise<string | null> {
  const BD = (window as any).BarcodeDetector;
  if (BD && !detector) { try { detector = new BD({ formats: ['qr_code'] }); } catch { detector = false; } }
  if (detector) {
    try { const r = await detector.detect(video); if (r?.[0]?.rawValue) return r[0].rawValue; } catch { /* fall back */ }
  }
  const scale = Math.min(1, 800 / Math.max(video.videoWidth, video.videoHeight));
  const c = document.createElement('canvas');
  c.width = Math.round(video.videoWidth * scale); c.height = Math.round(video.videoHeight * scale);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(video, 0, 0, c.width, c.height);
  const img = ctx.getImageData(0, 0, c.width, c.height);
  return jsQR(img.data, c.width, c.height, { inversionAttempts: 'attemptBoth' })?.data ?? null;
}

/* ---------------- Handing over to the UPI app ---------------- */

interface UpiNative { pay(o: { url: string }): Promise<{ resultCode: number; response: string }> }
const UpiPlugin = registerPlugin<UpiNative>('Upi');

export interface UpiOutcome { status: 'success' | 'failure' | 'submitted' | 'unknown'; txnId?: string; message: string }

export function parseUpiResponse(response: string): UpiOutcome {
  const q = new URLSearchParams(response.replace(/&amp;/g, '&'));
  const status = (q.get('Status') ?? q.get('status') ?? '').toUpperCase();
  const txnId = q.get('txnId') ?? q.get('txnid') ?? undefined;
  if (status === 'SUCCESS') return { status: 'success', txnId, message: 'Payment successful.' };
  if (status === 'SUBMITTED') return { status: 'submitted', txnId, message: 'Payment submitted. Check your UPI app for the final status.' };
  if (status === 'FAILURE' || status === 'FAILED') return { status: 'failure', txnId, message: 'The payment failed. No money should have left your account; check your UPI app.' };
  return { status: 'unknown', message: 'Your UPI app did not report a result. Check its history before trying again.' };
}

/** Opens the UPI app (the user enters their PIN there) and returns what the app reports. */
export async function handOverToUpi(url: string): Promise<UpiOutcome> {
  if (isNative) {
    try {
      const r = await UpiPlugin.pay({ url });
      return parseUpiResponse(r.response ?? '');
    } catch (e: any) {
      return { status: 'unknown', message: /no app|activity/i.test(String(e?.message)) ? 'No UPI app is installed.' : `Could not open the UPI app: ${e?.message ?? e}` };
    }
  }
  location.href = url;
  return { status: 'unknown', message: 'Opened your UPI app. Check it for the result.' };
}
