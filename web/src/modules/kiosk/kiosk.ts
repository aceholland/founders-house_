import type { OcrWord } from '../../core/ocr';

/*
 * Kiosk and payment helpers (sections 2.6 and 9.2 V6). OCR words are grouped into lines,
 * a spoken target is fuzzy-matched, and its position becomes words like "top right".
 */

export interface Line { text: string; x0: number; y0: number; x1: number; y1: number; confidence: number }

/** A second line of defence on sample kiosks. Text detection is imperfect,
 * so the UI also asks users to keep private screens outside the camera. */
export function privatePrompt(text: string) {
  return /\b(?:pin|mpin|otp|cvv|password|passcode|one[- ]time (?:code|password)|security code|verification code|sign in|log in)\b|पिन|पासवर्ड|ओटीपी/i.test(text);
}

export function groupLines(words: OcrWord[]): Line[] {
  const map = new Map<number, OcrWord[]>();
  words.forEach((w) => { if (!map.has(w.line)) map.set(w.line, []); map.get(w.line)!.push(w); });
  return [...map.values()].map((ws) => ({
    text: ws.map((w) => w.text).join(' '),
    x0: Math.min(...ws.map((w) => w.x0)), y0: Math.min(...ws.map((w) => w.y0)),
    x1: Math.max(...ws.map((w) => w.x1)), y1: Math.max(...ws.map((w) => w.y1)),
    confidence: ws.reduce((s, w) => s + w.confidence, 0) / ws.length
  }));
}

function norm(s: string) { return s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim(); }

function lev(a: string, b: string) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

/** Similarity between a target phrase and a line, tolerant of OCR errors (0..1). */
export function similarity(target: string, line: string): number {
  const t = norm(target), l = norm(line);
  if (!t || !l) return 0;
  if (l.includes(t)) return 1;
  const tw = t.split(' ');
  const lw = l.split(' ');
  let total = 0;
  for (const w of tw) {
    let best = 0;
    for (const x of lw) best = Math.max(best, 1 - lev(w, x) / Math.max(w.length, x.length));
    total += best;
  }
  return total / tw.length;
}

export function findTarget(target: string, lines: Line[]): { line: Line; score: number; ambiguous: boolean } | null {
  // A heading such as "Please confirm your details" should not compete
  // with a button whose entire label is "Confirm". Two exact hits are
  // still ambiguous, so the task must not advance in that case.
  const name=norm(target);
  if(!name)return null;
  const exact=lines.filter(line=>norm(line.text)===name);
  if(exact.length)return {line:exact[0],score:1,ambiguous:exact.length>1};
  const scored = lines.map((line) => ({ line, score: similarity(target, line.text) })).sort((a, b) => b.score - a.score);
  if (!scored.length || scored[0].score < 0.72) return null;
  const ambiguous = scored.length > 1 && scored[1].score > scored[0].score - 0.05 && scored[1].score >= 0.72;
  return { ...scored[0], ambiguous };
}

export function positionWords(line: Line, width: number, height: number): string {
  const cx = (line.x0 + line.x1) / 2 / width;
  const cy = (line.y0 + line.y1) / 2 / height;
  const v = cy < 0.34 ? 'top' : cy > 0.66 ? 'bottom' : 'middle';
  const h = cx < 0.34 ? 'left' : cx > 0.66 ? 'right' : 'centre';
  if (v === 'middle' && h === 'centre') return 'in the centre';
  return `at the ${v} ${h === 'centre' ? 'centre' : h}`;
}

/* ---------------- UPI ---------------- */

export const VPA_RE = /^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z][a-zA-Z0-9]{1,64}$/;

export function findUpiDetails(text: string): { vpa?: string; amount?: string; name?: string } {
  const vpa = text.match(/[a-zA-Z0-9.\-_]{2,}@[a-zA-Z][a-zA-Z0-9]{1,}/)?.[0];
  const amount = text.match(/(?:₹|rs\.?|inr|amount[:\s]*)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i)?.[1]?.replace(/,/g, '');
  const name = text.match(/(?:pay to|payee|name)[:\s]+([A-Za-z][A-Za-z .]{1,40})/i)?.[1]?.trim();
  return { vpa, amount, name };
}

export function upiLink(vpa: string, name: string, amount: string, note: string): string {
  const q = new URLSearchParams({ pa: vpa, pn: name, am: Number(amount).toFixed(2), cu: 'INR' });
  if (note) q.set('tn', note.slice(0, 50));
  return `upi://pay?${q.toString()}`;
}

export function amountWords(amount: string): string {
  const n = Number(amount);
  if (!Number.isFinite(n)) return amount;
  const rupees = Math.floor(n);
  const paise = Math.round((n - rupees) * 100);
  return `${rupees.toLocaleString('en-IN')} rupees${paise ? ` and ${paise} paise` : ''}`;
}

/* ---------------- Automated step-by-step kiosk workflows ---------------- */

export interface WorkflowStep { say: string; targets: string[]; readAmount?: boolean }
export interface Workflow { id: string; title: string; steps: WorkflowStep[] }

export const WORKFLOWS: Workflow[] = [
  { id: 'hospital', title: 'Hospital check-in', steps: [
    { say: 'Choose registration or check-in', targets: ['new registration', 'patient registration', 'registration', 'check in', 'new patient', 'opd'] },
    { say: 'Enter your mobile number', targets: ['mobile number', 'phone number', 'enter mobile', 'mobile'] },
    { say: 'Confirm', targets: ['confirm', 'submit', 'proceed', 'next'] },
    { say: 'Collect your token', targets: ['print token', 'token', 'collect', 'thank you'] }
  ] },
  { id: 'payment', title: 'Pay at a kiosk', steps: [
    { say: 'Choose pay', targets: ['pay now', 'make payment', 'payment', 'pay', 'checkout'] },
    { say: 'Choose UPI or scan QR', targets: ['upi', 'scan qr', 'qr code', 'bhim'] },
    { say: 'Check the amount, then confirm', targets: ['confirm', 'proceed', 'pay'], readAmount: true },
    { say: 'Payment finished', targets: ['successful', 'success', 'receipt', 'thank you'] }
  ] },
  { id: 'ticket', title: 'Ticket machine', steps: [
    { say: 'Choose ticket', targets: ['buy ticket', 'single journey', 'ticket', 'tickets'] },
    { say: 'Choose the destination', targets: ['select station', 'destination', 'station'] },
    { say: 'Choose how to pay', targets: ['upi', 'card', 'cash', 'pay'], readAmount: true },
    { say: 'Collect your ticket', targets: ['collect', 'take your ticket', 'print', 'thank you'] }
  ] }
];

/** Best match for any target of a step on the current screen. */
export function findStepTarget(step: WorkflowStep, lines: Line[]): { line: Line; score: number; target: string } | null {
  let best: { line: Line; score: number; target: string } | null = null;
  for (const t of step.targets) {
    const f = findTarget(t, lines);
    if (f && !f.ambiguous && (!best || f.score > best.score)) best = { line: f.line, score: f.score, target: t };
  }
  return best;
}

/** Advance when the next step's label is visible and the current one is gone (the screen changed). */
export function nextStepIndex(wf: Workflow, index: number, lines: Line[]): number {
  for (let j = Math.min(wf.steps.length - 1, index + 2); j > index; j--) {
    const next = findStepTarget(wf.steps[j], lines);
    const current = findStepTarget(wf.steps[index], lines);
    if (next && next.score >= 0.85 && (!current || current.score < 0.85 || next.score > current.score)) return j;
  }
  return index;
}
