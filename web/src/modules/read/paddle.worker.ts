import * as ort from 'onnxruntime-web/wasm';
import { decodeCtc, detectLines, dictionary, inputTensor, isolatedLine, lineWords, scaleBox, scripts, type Box, type Scan } from './paddle';
import type { OcrResult, OcrWord } from '../../core/ocr';

// One disposable worker per capture. Closing it cancels pending model fetches
// and synchronous WASM evaluation without keeping a scan alive on the UI thread.
async function load(url: string) {
  const response = await fetch(url, { credentials:'omit' });
  if (!response.ok) throw new Error('Could not load the local reading model.');
  return response;
}
async function session(url: string) {
  const bytes = new Uint8Array(await (await load(url)).arrayBuffer());
  const model = await ort.InferenceSession.create(bytes,{executionProviders:['wasm'],enableMemPattern:false,logSeverityLevel:3});
  if (model.inputNames.length !== 1 || model.inputNames[0] !== 'x' || model.outputNames[0] !== 'fetch_name_0') {
    await model.release();
    throw new Error('Missing OCR model input or output.');
  }
  return model;
}
async function run(model: ort.InferenceSession, scan: Scan, box?: Box) {
  const input = inputTensor(scan,box);
  const tensor = new ort.Tensor('float32',input.data,[1,3,input.height,input.width]);
  try {
    const out = (await model.run({x:tensor})).fetch_name_0;
    if (!(out.data instanceof Float32Array)) throw new Error('Invalid OCR output.');
    return out;
  } finally { input.data.fill(0); tensor.dispose(); }
}
async function detect(scan: Scan) {
  const model = await session(scan.base+'detector.onnx');
  try {
    const out = await run(model,scan);
    try {
      const [batch,channels,height,width] = out.dims;
      if (out.dims.length !== 4 || batch !== 1 || channels !== 1) throw new Error('Unexpected detection output.');
      const {boxes,limited} = detectLines(out.data as Float32Array,width,height);
      return {boxes:boxes.map(box=>scaleBox(box,{width,height},scan)),limited};
    } finally { out.dispose(); }
  } finally { await model.release(); }
}

async function recognize(scan: Scan): Promise<OcrResult> {
  const {width,height,lang} = scan;
  const script = scripts[lang];
  const engine = 'PaddleOCR v5 · '+script.title;
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = scan.wasm;
  ort.env.logLevel = 'error';
  const {boxes,limited} = scan.singleLine ?
    {boxes:[isolatedLine(scan)],limited:false} : await detect(scan);
  if (!boxes.length) return {engine,width,height,text:'',words:[],confidence:0,
    note:'No text regions detected. Frame one horizontal line and try Single line.'};
  const root = scan.base + script.name;
  const vocab = dictionary(await (await load(root+'.vocab')).text(),script.classes);
  const model = await session(root+'.onnx');
  const words: OcrWord[] = [];
  let weight = 0, sum = 0, text = '', partial = limited;
  try {
    for (let i=0; i<boxes.length; i++) {
      const box = boxes[i];
      const out = await run(model,scan,box);
      try {
        const [batch,steps,classes] = out.dims;
        if (out.dims.length !== 3 || batch !== 1 || classes !== script.classes) throw new Error('Unexpected recognition output.');
        const decoded = decodeCtc(out.data as Float32Array,steps,vocab);
        if (!decoded.text) continue;
        if (text.length + decoded.text.length + 1 > 6000) { partial = true; break; }
        const size = [...decoded.text].length;
        weight += size;
        sum += Math.min(box.confidence,decoded.confidence)*size;
        words.push(...lineWords(decoded,box,i));
        text += (text?'\n':'')+decoded.text;
      } finally { out.dispose(); }
    }
  } finally { await model.release(); }
  const note = !text ? 'No readable text. Check the script or try a closer view.' :
    partial ? 'Partial page. Capture smaller sections to read the remaining lines.' : undefined;
  return {engine,width,height,text,words,confidence:weight?Math.round(100*sum/weight):0,note};
}

self.onmessage = async ({data}: MessageEvent<Scan>) => {
  try { self.postMessage({result: await recognize(data)}); }
  catch { self.postMessage({error:'The offline PaddleOCR model could not read this image. Check that the model is installed.'}); }
  finally { data.rgba.fill(0); }
};
