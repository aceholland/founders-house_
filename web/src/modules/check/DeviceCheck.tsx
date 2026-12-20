import { useEffect, useRef, useState } from 'react';
import { asset, audioClassifier, imageEmbedder, objectDetector, videoTs } from '../../core/models';
import { recognize } from '../../core/ocr';
import { android } from '../../core/assistant';
import { checkOfflineSpeech } from '../../core/speech';
import { extract } from '../notebook/qa';
import { ownResource, ResourceOwner } from '../../core/resources';
import { Button, Card, Note, Screen } from '../../ui/kit';
import { checkDepthSample, depthAvailable } from '../guide/depth';
import { replayAlerts, type ReplayResult } from './alertReplay';

const labels = ['Depth', 'EfficientDet', 'PP-OCRv5', 'YAMNet', 'Language', 'Vosk English', 'Vosk Hindi', 'MobileNet','DistilBERT'] as const;
type Label = typeof labels[number];
type Result = { name: Label; pass: boolean; detail: string };

function videoSample(owner: ResourceOwner): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    const timer = window.setTimeout(() => reject(new Error('Video timeout')), 9000);
    owner.cleanup(() => {
      clearTimeout(timer);
      v.onloadeddata = v.onerror = null;
      v.pause(); v.removeAttribute('src'); v.load();
      reject(new Error('Stopped'));
    });
    v.onloadeddata = () => { clearTimeout(timer); resolve(v); };
    v.onerror = () => { clearTimeout(timer); reject(new Error('Sample video unavailable')); };
    v.src = asset('signs/hello.mp4');
    v.load();
  });
}

async function sampleText(owner: ResourceOwner): Promise<string> {
  const canvas = document.createElement('canvas');
  canvas.width = 380; canvas.height = 90;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = 'bold 62px sans-serif';
  ctx.fillStyle = '#111111';
  ctx.fillText('HELLO', 190, 46);
  const controller = new AbortController();
  owner.cleanup(() => { controller.abort(); canvas.width = 0; });
  const result = await recognize(canvas, 'eng', { engine: 'handwriting', singleLine: true, signal: controller.signal });
  if (result.text.replace(/\s+/g, '').toUpperCase() !== 'HELLO' || !result.engine?.startsWith('PaddleOCR v5')) {
    throw new Error('Sample word did not match');
  }
  return `Read HELLO · ${result.confidence}% confidence`;
}

async function sampleSound(owner: ResourceOwner): Promise<string> {
  const classifier = await audioClassifier();
  if (!owner.active) throw new Error('Stopped');
  const tone = Float32Array.from({length: 15600}, (_, i) => .3 * Math.sin(i * 2 * Math.PI * 440 / 16000));
  const results = classifier.classify(tone, 16000);
  const categories = results[0]?.classifications[0]?.categories ?? [];
  if (!categories.length || !categories.every(c => Number.isFinite(c.score)) ||
      !categories.some(c => c.score > 0 && c.score <= 1)) throw new Error('Invalid audio output');
  const top = categories.reduce((a,b) => a.score > b.score ? a : b);
  return `Generated tone · ${top.categoryName || 'class ' + top.index}`;
}

async function sampleImage(owner: ResourceOwner): Promise<string> {
  const model = await imageEmbedder();
  if (!owner.active) throw new Error('Stopped');
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 224;
  const ctx = canvas.getContext('2d')!;
  const render = (pattern: 'circle' | 'checkerboard') => {
    ctx.fillStyle = '#fff9ef';
    ctx.fillRect(0, 0, 224, 224);
    if (pattern === 'circle') {
      ctx.fillStyle = '#ae2034';
      ctx.beginPath();
      ctx.arc(112, 112, 84, 0, 2 * Math.PI);
      ctx.fill();
    } else {
      ctx.fillStyle = '#122c63';
      for (let i = 0; i < 8; i++) for (let j = i % 2; j < 8; j += 2) {
        ctx.fillRect(i * 28, j * 28, 28, 28);
      }
    }
    const vector = model.embed(canvas).embeddings[0]?.floatEmbedding;
    if (vector?.length !== 1024 || !vector.every(Number.isFinite)) throw new Error('Invalid MobileNet output');
    const length = Math.hypot(...vector);
    if (!(length > 0) || !Number.isFinite(length)) throw new Error('Empty MobileNet output');
    return Array.from(vector, x => x / length);
  };
  const original = render('circle');
  const similarity = (other: number[]) => original.reduce((score, x, i) => score + x * other[i], 0);
  const different = similarity(render('checkerboard'));
  const repeated = similarity(render('circle'));
  if (repeated < .995 || repeated - different < .01) throw new Error('Image comparison failed');
  return `1024 dimensions · repeat ${repeated.toFixed(3)} · different ${different.toFixed(3)}`;
}

function AlertReplay({disabled}:{disabled:boolean}) {
  const [cases,setCases]=useState<ReplayResult[]>([]);
  const [failed,setFailed]=useState(false);
  function run() {
    setFailed(false);
    try { setCases(replayAlerts()); }
    catch { setCases([]);setFailed(true); }
  }
  const passed=cases.filter(c=>c.pass).length;
  return <Card>
    <h2 className="card-title">Walking alerts</h2>
    <p>Replay synthetic scenes without opening the camera, playing sounds or vibrating. This tests alert logic only. Camera accuracy and road safety need separate checks.</p>
    <Button icon="check" onClick={run} disabled={disabled}>Test alert logic</Button>
    <p role="status" aria-live="polite">{failed?'Alert replay unavailable. Try again.':cases.length?
      passed+' of '+cases.length+' synthetic scenes passed.':''}</p>
    {cases.length>0 && <>
      <p className="small muted">Counts show new alerts. One continuous warning counts once.</p>
      <ul className="list">{cases.map(c=><li key={c.name}>
        <strong>{c.name} · {c.pass?'Pass':'Check failed'}</strong>
        <p>{c.warnings} {c.warnings===1?'warning':'warnings'} · {c.stops} STOP{c.stops===1?'':'s'}
          {c.firstStopMs===0?' · First frame':''}</p>
        {!c.pass && <p>Expected {c.expectedWarnings} warnings and {c.expectedStops} STOP alerts within the test window.</p>}
      </li>)}</ul>
    </>}
  </Card>;
}

export default function DeviceCheck() {
  const active = useRef<ResourceOwner | null>(null);
  const [results, setResults] = useState<Result[]>([]);
  const [checking, setChecking] = useState('');
  const [stopped, setStopped] = useState(false);

  useEffect(() => () => active.current?.release(), []);

  async function run() {
    if (active.current?.active) return;
    const owner = ownResource('offline-check', { exclusive: true });
    if (!owner.active) return;
    active.current = owner;
    let finished = false;
    owner.cleanup(() => {
      if (active.current === owner) {
        active.current = null;
        setChecking('');
        setStopped(!finished);
      }
    });
    setStopped(false); setResults([]);
    setChecking('Loading sample video');
    const video = await videoSample(owner).catch(() => null);
    if (!owner.active) return;
    for (const name of labels) {
      setChecking('Checking ' + name);
      const started = performance.now();
      let detail = '', pass = false;
      try {
        if (name === 'Depth') {
          if (!depthAvailable()) throw new Error('Android Live build required');
          if (!video) throw new Error('Sample video unavailable');
          const out = await checkDepthSample(video, owner);
          detail = `${out.samples} relative depth samples · ${out.ms} ms inference`;
        } else if (name === 'EfficientDet') {
          if (!video) throw new Error('Sample video unavailable');
          const detector = await objectDetector();
          if (!owner.active) return;
          const result = detector.detectForVideo(video, videoTs());
          const person = result.detections.find(d => d.categories[0]?.categoryName === 'person');
          if (!person) throw new Error('Person missing in sample');
          detail = `Person detected · ${Math.round(person.categories[0].score * 100)}% confidence`;
        } else if (name === 'PP-OCRv5') detail = await sampleText(owner);
        else if (name === 'MobileNet') detail = await sampleImage(owner);
        else if (name === 'DistilBERT'){
          const controller=new AbortController();
          owner.cleanup(()=>controller.abort());
          const answer=await extract('Maya studies physics in Chennai. Her brother studies music in Delhi.', 'Where does Maya study physics?',controller.signal);
          if(answer?.text.toLowerCase()!=='chennai')throw new Error('Expected the city in the first passage');
          detail='Extracted Chennai from passage '+answer.passage;
        }
        else if(name==='YAMNet') detail = await sampleSound(owner);
        else if(name==='Language'){
          const out=await android.score({query:'Read this document aloud',options:['Read printed text from my notes','Find a step free route']});
          if(!out.dimensions||out.scores.length!==2||!(out.scores[0]>out.scores[1]))throw new Error('Document match failed');
          detail='Matched reading · '+out.dimensions+' dimensions';
        }else{
          const speech=await checkOfflineSpeech(name==='Vosk Hindi'?'hi-IN':'en-US');
          if(!speech.ok)throw new Error(speech.reason);
          detail=speech.reason;
        }
        pass = true;
      } catch (e) {
        detail = e instanceof Error && e.message.length < 100 ? e.message : 'Model could not complete this sample.';
      }
      if (!owner.active) return;
      const elapsed = Math.round(performance.now() - started);
      setResults(old => [...old, { name, pass, detail: `${detail} · ${elapsed} ms total` }]);
    }
    finished = true;
    owner.release();
  }

  const passed = results.filter(r => r.pass).length;
  const headline = checking || (stopped ? 'Checks stopped' : results.length ? `${passed} of ${labels.length} passed` : `Ready to check ${labels.length} models`);
  return <Screen title="Device check" icon="check" tone="visual" subtitle="Offline model samples">
    <Card>
      {checking ? <Button big icon="stop" kind="danger" onClick={() => active.current?.release()}>Stop checks</Button>
        : <Button big icon="check" kind="primary" onClick={run}>Run offline checks</Button>}
      <div role="status" aria-live="polite" aria-atomic="true">
        <h2 className="card-title">{headline}</h2>
        {results.length > 0 && <p>{results.map(r => r.name + (r.pass ? ' PASS' : ' FAIL')).join(' · ')}</p>}
      </div>
    </Card>
    {results.length > 0 && <Card><ul className="list">{results.map(r => <li key={r.name}>
      <strong>{r.name}</strong><p className="muted small">{r.detail}</p>
    </li>)}</ul></Card>}
    <Note>Uses a muted sign clip, generated shapes, text, a tone, silence and synthetic English and Hindi speech. No camera or microphone access. Real-world accuracy can vary.</Note>
    <AlertReplay disabled={!!checking}/>
  </Screen>;
}
