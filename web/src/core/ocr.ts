import { createWorker, type Worker as PrintWorker } from 'tesseract.js';
import { asset } from './models';
import type { Scan } from '../modules/read/paddle';

export type OcrLang = 'eng' | 'hin' | 'eng+hin' | 'tam' | 'tel';
export type OcrOptions = { engine?: 'print' | 'handwriting' | 'paddle'; singleLine?: boolean; signal?: AbortSignal };

export interface OcrWord { text: string; confidence: number; x0: number; y0: number; x1: number; y1: number; line: number }
export interface OcrResult {
  text: string; words: OcrWord[]; confidence: number; width: number; height: number;
  engine?: string; note?: string;
}

let worker: Promise<PrintWorker> | null = null;
let workerLang: OcrLang | null = null;
let printQueue = Promise.resolve();

function discardPrintWorker() {
  const previous = worker;
  worker = null; workerLang = null;
  if (previous) void previous.then(w=>w.terminate()).catch(()=>undefined);
}
function getWorker(lang: OcrLang): Promise<PrintWorker> {
  if (worker && workerLang === lang) return worker;
  discardPrintWorker();
  workerLang = lang;
  const loading = worker = createWorker(lang, 1, {
    workerPath: asset('tesseract/worker.min.js'),
    corePath: asset('tesseract/core'),
    langPath: asset('tessdata'),
    gzip: false,
    workerBlobURL: false,
    cacheMethod: 'none'
  });
  loading.catch(() => { if (worker === loading) discardPrintWorker(); });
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

const aborted = () => new DOMException('Reading stopped.', 'AbortError');

function paddleRead(canvas: HTMLCanvasElement, lang: OcrLang, options: OcrOptions): Promise<OcrResult> {
  const {width,height} = canvas;
  return new Promise((resolve,reject)=>{
    const rgba = canvas.getContext('2d')!.getImageData(0,0,width,height).data;
    const message: Scan = {width,height,rgba,lang,singleLine:!!options.singleLine,
      base:asset('paddleocr/'),wasm:asset('ort/')};
    const reader = new Worker(new URL('../modules/read/paddle.worker.ts',import.meta.url),{ type:'module' });
    const timeout = setTimeout(()=>fail(new Error('Reading timed out. Try a smaller area.')),90000);
    const stop = () => {
      clearTimeout(timeout);
      options.signal?.removeEventListener('abort',cancel);
      reader.terminate();
    };
    const fail = (error: unknown) => { stop(); reject(error); };
    const cancel = () => fail(aborted());
    options.signal?.addEventListener('abort',cancel,{once:true});
    reader.onerror = () => fail(new Error('Could not start offline handwriting recognition.'));
    reader.onmessage = ({data}) => {
      stop();
      if (data.result) resolve(data.result);
      else reject(new Error(data.error ?? 'No reading returned.'));
    };
    try { reader.postMessage(message,[rgba.buffer]); }
    catch (error) { fail(error); }
  });
}

async function printed(canvas: HTMLCanvasElement, lang: OcrLang, signal?: AbortSignal): Promise<OcrResult> {
  const w = await getWorker(lang);
  if (signal?.aborted) throw aborted();
  const source = prepare(canvas);
  const { data } = await w.recognize(source).finally(()=>{source.width=0;});
  const words: OcrWord[] = [];
  (data.lines ?? []).forEach((line: any, li: number) => {
    (line.words ?? []).forEach((wd: any) => {
      const text = String(wd.text ?? '').trim();
      if (text) words.push({ text, confidence: wd.confidence ?? 0, x0: wd.bbox.x0, y0: wd.bbox.y0, x1: wd.bbox.x1, y1: wd.bbox.y1, line: li });
    });
  });
  return { text: (data.text ?? '').trim(), words, confidence: data.confidence ?? 0, width: canvas.width, height: canvas.height, engine:'Tesseract' };
}

/** Keep Tesseract for English / Hindi print. Handwriting and the two additional
 * scripts always run the separate PP-OCRv5 models and never silently fall back. */
export async function recognize(canvas: HTMLCanvasElement, lang: OcrLang = 'eng', options: OcrOptions = {}): Promise<OcrResult> {
  const {signal} = options;
  if (signal?.aborted) throw aborted();
  if (!canvas.width || !canvas.height || canvas.width * canvas.height > 9_000_000) throw new Error('Choose a smaller, non-empty image.');
  if (options.engine === 'handwriting' || options.engine === 'paddle' || lang === 'tam' || lang === 'tel') {
    return paddleRead(canvas,lang,options);
  }
  // A shared print worker cannot change language while an earlier frame is in flight.
  const task = printQueue.then(async ()=>{
    if (signal?.aborted) throw aborted();
    if (!signal) return printed(canvas,lang);
    let cancel!: () => void;
    const stop = new Promise<never>((_,reject)=>{
      cancel = () => { discardPrintWorker(); reject(aborted()); };
      signal.addEventListener('abort',cancel,{once:true});
    });
    try { return await Promise.race([printed(canvas,lang,signal),stop]); }
    finally { signal.removeEventListener('abort',cancel); }
  });
  printQueue = task.then(()=>undefined,()=>undefined);
  return task;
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
