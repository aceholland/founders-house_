import { createWorker, Worker } from 'tesseract.js';
import { asset } from './models';

/*
 * Offline text recognition with Tesseract (LSTM engine) and the English and Hindi language
 * data bundled with the Android app (section 2.3: printed text first, handwriting as beta).
 */

export type OcrLang = 'eng' | 'hin' | 'eng+hin';

export interface OcrWord { text: string; confidence: number; x0: number; y0: number; x1: number; y1: number; line: number }
export interface OcrResult { text: string; words: OcrWord[]; confidence: number; width: number; height: number }

let worker: Promise<Worker> | null = null;
let workerLang: OcrLang | null = null;

async function getWorker(lang: OcrLang): Promise<Worker> {
  if (worker && workerLang === lang) return worker;
  if (worker) { const w = await worker; await w.terminate(); }
  workerLang = lang;
  worker = createWorker(lang, 1, {
    workerPath: asset('tesseract/worker.min.js'),
    corePath: asset('tesseract/core'),
    langPath: asset('tessdata'),
    gzip: false,
    workerBlobURL: false,
    cacheMethod: 'none'
  });
  worker.catch(() => { worker = null; workerLang = null; });
  return worker;
}

/** Light pre-processing: grayscale and contrast stretch, which helps on phone photos. */
function prepare(src: HTMLCanvasElement): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = src.width; c.height = src.height;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(src, 0, 0);
  const img = ctx.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  let lo = 255, hi = 0;
  for (let i = 0; i < d.length; i += 4) {
    const g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    d[i] = g; if (g < lo) lo = g; if (g > hi) hi = g;
  }
  const span = Math.max(1, hi - lo);
  for (let i = 0; i < d.length; i += 4) { const v = ((d[i] - lo) / span) * 255; d[i] = d[i + 1] = d[i + 2] = v; }
  ctx.putImageData(img, 0, 0);
  return c;
}

export async function recognize(canvas: HTMLCanvasElement, lang: OcrLang = 'eng'): Promise<OcrResult> {
  const w = await getWorker(lang);
  const { data } = await w.recognize(prepare(canvas));
  const words: OcrWord[] = [];
  (data.lines ?? []).forEach((line: any, li: number) => {
    (line.words ?? []).forEach((wd: any) => {
      const text = String(wd.text ?? '').trim();
      if (text) words.push({ text, confidence: wd.confidence ?? 0, x0: wd.bbox.x0, y0: wd.bbox.y0, x1: wd.bbox.x1, y1: wd.bbox.y1, line: li });
    });
  });
  return { text: (data.text ?? '').trim(), words, confidence: data.confidence ?? 0, width: canvas.width, height: canvas.height };
}

export function imageFileToCanvas(file: File, maxSide = 2000): Promise<HTMLCanvasElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const im = new Image();
    im.onload = () => {
      const s = Math.min(1, maxSide / Math.max(im.width, im.height));
      const c = document.createElement('canvas');
      c.width = Math.round(im.width * s); c.height = Math.round(im.height * s);
      c.getContext('2d')!.drawImage(im, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c);
    };
    im.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That image could not be opened.')); };
    im.src = url;
  });
}

/** Character error rate CER = (S + D + I) / N via Levenshtein distance (section 9.2 V3). */
export function cer(reference: string, hypothesis: string): number {
  const r = [...reference.trim()], h = [...hypothesis.trim()];
  if (!r.length) return h.length ? 1 : 0;
  let prev = Array.from({ length: h.length + 1 }, (_, j) => j);
  for (let i = 1; i <= r.length; i++) {
    const cur = [i];
    for (let j = 1; j <= h.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (r[i - 1] === h[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[h.length] / r.length;
}
