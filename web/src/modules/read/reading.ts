import type { OcrLang, OcrWord } from '../../core/ocr';
import { isSensitiveMemory } from '../scene/memory';

export const CORR_KEY = 'guide.ocrfix.v1';
export type Word = OcrWord & { corrected?:boolean };
export type Fixes = Record<string,string>;

export function speechLanguage(lang: OcrLang,text='') {
  if (lang==='eng+hin') return /[\u0900-\u097F]/.test(text)?'hi-IN':'en-IN';
  return {eng:'en-IN',hin:'hi-IN',tam:'ta-IN',tel:'te-IN'}[lang];
}

export function safeFix(original: string, replacement: string) {
  return [original,replacement].every(s=>!!s.trim() && s.length<=80 &&
    !/[\p{C}\p{N}@₹£$€]/u.test(s) && !isSensitiveMemory(s) &&
    !['__proto__','constructor','prototype'].includes(s));
}

export function loadCorrections(): Fixes {
  try {
    const entries: unknown = JSON.parse(localStorage.getItem(CORR_KEY)??'{}');
    if (!entries || typeof entries !== 'object' || Array.isArray(entries)) return {};
    return Object.fromEntries(Object.entries(entries)
      .filter(([key,value])=>typeof value==='string' && safeFix(key,value)).slice(-100));
  } catch { return {}; }
}

export function applyCorrections(words: OcrWord[], fixes: Fixes): Word[] {
  return words.map(w=>Object.prototype.hasOwnProperty.call(fixes,w.text) && safeFix(w.text,fixes[w.text])
    ? {...w,text:fixes[w.text],corrected:true} : w);
}

export function linesOf(words: OcrWord[]) {
  const lines = new Map<number,string[]>();
  words.forEach(w=>{
    if (!lines.has(w.line)) lines.set(w.line,[]);
    lines.get(w.line)!.push(w.text);
  });
  return [...lines.values()].map(values=>values.join(' '));
}

export function textWords(text:string): Word[] {
  return text.split(/\r?\n/).flatMap((line,n)=>line.split(/\s+/).filter(Boolean).map(value=>({
    text:value, confidence:100, x0:0, x1:0, y0:0, y1:0, line:n
  })));
}

export function privateReading(text: string) {
  return /\b(?:pin|mpin|otp|cvv|password|passcode|one.time code|verification code|bank account)\b|(?:\p{N}[\s.-]*){10,}|पिन|पासवर्ड|ओटीपी|upi:\/\/|@/iu.test(text);
}
