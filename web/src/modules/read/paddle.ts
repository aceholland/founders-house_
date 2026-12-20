import type { OcrLang, OcrWord } from '../../core/ocr';

// Ported from Guide's PaddleOcrCore.kt and PaddleOcrReader.kt. The PP-OCRv5
// dictionaries and training configurations are documented in PADDLEOCR_NOTICE.txt.
export const scripts = {
  eng: { name: 'english', title: 'English', classes: 438 },
  hin: { name: 'devanagari', title: 'Devanagari', classes: 570 },
  'eng+hin': { name: 'devanagari', title: 'Devanagari', classes: 570 },
  tam: { name: 'tamil', title: 'Tamil', classes: 515 },
  tel: { name: 'telugu', title: 'Telugu', classes: 542 }
} as const;

export type Size = { width: number; height: number };
export type Box = { left: number; top: number; right: number; bottom: number; confidence: number };
export type Scan = Size & {
  rgba: Uint8ClampedArray;
  lang: OcrLang;
  singleLine: boolean;
  base: string;
  wasm: string;
};
export const MAX_LINES = 40;
const MAP_LIMIT = 1024;
const LIMIT = 1000;
const w = (b: Box) => b.right - b.left;
const h = (b: Box) => b.bottom - b.top;

function validateSize(width: number, height: number) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) {
    throw new Error('Invalid image dimensions.');
  }
}

export function detectorSize(width: number, height: number): Size {
  validateSize(width, height);
  const scale = 960 / Math.max(width, height);
  const align = (n: number) => Math.max(128, Math.min(MAP_LIMIT, Math.ceil(Math.floor(n * scale) / 128) * 128));
  return { width: align(width), height: align(height) };
}

export function recognitionSize(width: number, height: number) {
  validateSize(width, height);
  const contentWidth = Math.max(1, Math.min(1600, Math.ceil(48 * width / height)));
  return { width: Math.max(320, Math.ceil(contentWidth / 32) * 32), height: 48, contentWidth };
}

/** Trim wide white margins on an explicitly selected single line. Keep the
 * original crop for dark backgrounds, faint pencil or very little ink. */
export function isolatedLine({width,height,rgba}: Pick<Scan,'rgba'|'width'|'height'>): Box {
  const original = {left:0,top:0,right:width,bottom:height,confidence:1};
  let left=width, top=height, right=0, bottom=0, pixels=0;
  for (let i=0; i<width*height; i++) {
    const k=i*4;
    if (rgba[k+3] < 150 || rgba[k]*.3+rgba[k+1]*.6+rgba[k+2]*.1 > 155) continue;
    const x=i%width, y=Math.floor(i/width);
    left=Math.min(left,x); right=Math.max(right,x+1);
    top=Math.min(top,y); bottom=Math.max(bottom,y+1); pixels++;
  }
  if (pixels < 30 || pixels > .45*width*height || bottom-top<5) return original;
  const pad=Math.ceil((bottom-top)*.18);
  return {left:Math.max(0,left-pad),top:Math.max(0,top-pad),
    right:Math.min(width,right+pad),bottom:Math.min(height,bottom+pad),confidence:1};
}

export function dictionary(raw: string, classes: number) {
  const words = raw.replace(/\r?\n$/, '').split(/\r?\n/);
  if (words.length + 1 !== classes || words[words.length - 1] !== ' ' || words.some(word => !word)) {
    throw new Error('OCR dictionary and model differ.');
  }
  return words;
}

export function decodeCtc(probabilities: Float32Array, steps: number, vocabulary: string[]) {
  const classes = vocabulary.length + 1;
  if (!vocabulary.length || steps < 1 || steps > 4096 || probabilities.length !== steps * classes) {
    throw new Error('Invalid recognizer dimensions.');
  }
  let previous = 0, sum = 0;
  const symbols: { token: string; step: number; score: number }[] = [];
  for (let i = 0; i < steps; i++) {
    let best = 0, score = -Infinity;
    for (let j = 0; j < classes; j++) {
      const value = probabilities[i * classes + j];
      if (Number.isFinite(value) && value > score) { best = j; score = value; }
    }
    if (!(score >= 0 && score <= 1.001)) throw new Error('Invalid recognition score.');
    if (best && best !== previous) {
      score = Math.min(1, score);
      sum += score;
      symbols.push({ token: vocabulary[best - 1], step: i, score });
    }
    previous = best;
  }
  return {
    symbols, steps,
    text: symbols.map(s => s.token).join('').trim(),
    confidence: symbols.length ? sum / symbols.length : 0
  };
}

// CTC time steps give approximate horizontal extents within a detected line.
// Scores are estimates from the matched tokens, never calibrated probabilities.
export function lineWords(decoded: ReturnType<typeof decodeCtc>, box: Box, line: number): OcrWord[] {
  const size = recognitionSize(w(box), h(box));
  const scale = w(box) * size.width / (size.contentWidth * decoded.steps);
  const result: OcrWord[] = [];
  let text = '', sum = 0, count = 0, start = 0, end = 0;
  function flush() {
    if (!count) return;
    const x0 = Math.min(box.right - 1, box.left + Math.floor(start * scale));
    const x1 = Math.min(box.right, Math.max(x0 + 1, box.left + Math.ceil((end + 1) * scale)));
    result.push({text, confidence: 100 * Math.min(box.confidence, sum / count), line, x0, y0:box.top, x1, y1:box.bottom});
    text = ''; count = 0; sum = 0;
  }
  for (const item of decoded.symbols) {
    if (!item.token.trim()) { flush(); continue; }
    if (!count) start = item.step;
    text += item.token; end = item.step; sum += item.score; count++;
  }
  flush();
  return result;
}

function sameRow(a: Box, b: Box) {
  const overlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  const distance = Math.abs(a.top + a.bottom - b.top - b.bottom) / 2;
  return overlap >= .55 * Math.min(h(a),h(b)) && distance <= .6 * Math.max(h(a),h(b));
}

function order(components: Box[]) {
  const merged: Box[] = [];
  for (const b of components.sort((a,b)=>a.left - b.left)) {
    let i = merged.length - 1;
    for (; i >= 0; i--) {
      const a = merged[i];
      if (sameRow(a,b) && b.left - a.right <= .65 * Math.min(h(a),h(b))) break;
    }
    if (i < 0) merged.push(b);
    else {
      const a = merged[i];
      a.top = Math.min(a.top,b.top);
      a.right = Math.max(a.right,b.right);
      a.bottom = Math.max(a.bottom,b.bottom);
      a.confidence = Math.min(a.confidence,b.confidence);
    }
  }
  const rows: Box[][] = [];
  for (const box of merged.sort((a,b)=>a.top+a.bottom-b.top-b.bottom)) {
    const row = rows[rows.length - 1];
    if (row && sameRow(row[0],box)) row.push(box);
    else rows.push([box]);
  }
  return rows.flatMap(row=>row.sort((a,b)=>a.left-b.left));
}

export function detectLines(p: Float32Array, width: number, height: number) {
  validateSize(width, height);
  if (width > MAP_LIMIT || height > MAP_LIMIT || p.length !== width * height) throw new Error('Invalid text map.');
  const seen = new Uint8Array(p.length);
  const queue = new Int32Array(p.length);
  const good = (i: number) => !seen[i] && p[i] >= .3 && p[i] <= 1.001;
  const regions: Box[] = [];
  for (let i = 0; i < p.length; i++) {
    if (!good(i)) continue;
    queue[0] = i;
    seen[i] = 1;
    let head = 0, tail = 1, score = 0, left = width, top = height, right = 0, bottom = 0;
    while (head < tail) {
      const j = queue[head++], x = j % width, y = Math.floor(j / width);
      left = Math.min(left,x); right = Math.max(right,x+1);
      top = Math.min(top,y); bottom = Math.max(bottom,y+1);
      score += p[j];
      for (let ty = Math.max(0,y-1); ty <= Math.min(height-1,y+1); ty++) {
        for (let tx = Math.max(0,x-1); tx <= Math.min(width-1,x+1); tx++) {
          const k = ty*width + tx;
          if (good(k)) { seen[k] = 1; queue[tail++] = k; }
        }
      }
    }
    if (right-left >= 3 && bottom-top >= 3 && tail >= 8 && score/tail >= .6) {
      regions.push({left,top,right,bottom,confidence:Math.min(1,score/tail)});
    }
  }
  const rank = (b:Box) => w(b)*h(b)*b.confidence;
  const sorted = order(regions.sort((a,b)=>rank(b)-rank(a)).slice(0,LIMIT));
  const boxes = sorted.slice(0,MAX_LINES).map(box=>{
    const margin = Math.max(1,Math.ceil(w(box)*h(box)*1.5 / (2*(w(box)+h(box)))));
    return { left: Math.max(0,box.left-margin), top: Math.max(0,box.top-margin),
      right: Math.min(width,box.right+margin), bottom: Math.min(height,box.bottom+margin),
      confidence: box.confidence };
  });
  return {boxes, limited:regions.length > LIMIT || sorted.length > MAX_LINES};
}

export function scaleBox(box: Box, map: Size, image: Size): Box {
  const x = image.width/map.width, y = image.height/map.height;
  const left = Math.max(0,Math.min(image.width-1,Math.floor(box.left*x)));
  const top = Math.max(0,Math.min(image.height-1,Math.floor(box.top*y)));
  return {left, top, right:Math.min(image.width,Math.max(left+1,Math.ceil(box.right*x))),
    bottom:Math.min(image.height,Math.max(top+1,Math.ceil(box.bottom*y))), confidence:box.confidence};
}

// Bilinear resize in the worker avoids a dependency on OffscreenCanvas support.
// Flatten transparent pixels onto white, then output BGR in CHW order.
export function inputTensor(src: Pick<Scan,'rgba'|'width'|'height'>, crop?: Box) {
  const box = crop ?? {left:0,top:0,right:src.width,bottom:src.height,confidence:1};
  const size = crop ? recognitionSize(w(box),h(box)) : detectorSize(src.width,src.height);
  const {width,height} = size;
  const content = 'contentWidth' in size ? size.contentWidth as number : width;
  const plane = width * height;
  const data = new Float32Array(plane * 3);
  const pixels = src.rgba;
  const color = (offset: number, channel: number) => 255 + (pixels[offset+channel]-255)*pixels[offset+3]/255;
  const mean = [.485,.456,.406], sd = [.229,.224,.225];
  for (let y=0; y<height; y++) {
    const sy = Math.max(box.top,box.top + (y+.5)*h(box)/height-.5);
    const y0 = Math.floor(sy), y1 = Math.min(y0+1,box.bottom-1), v = sy-y0;
    for (let x=0; x<content; x++) {
      const sx = Math.max(box.left,box.left + (x+.5)*w(box)/content-.5);
      const x0 = Math.floor(sx), x1 = Math.min(x0+1,box.right-1), u = sx-x0;
      const a = (y0*src.width+x0)*4, b = (y0*src.width+x1)*4;
      const c = (y1*src.width+x0)*4, d = (y1*src.width+x1)*4;
      for(let k=0;k<3;k++) {
        const ch = 2-k;
        const pixel = (color(a,ch)*(1-u)+color(b,ch)*u)*(1-v)+(color(c,ch)*(1-u)+color(d,ch)*u)*v;
        data[k*plane+y*width+x] = crop ? pixel/127.5-1 : (pixel/255-mean[k])/sd[k];
      }
    }
  }
  return {data,width,height};
}
