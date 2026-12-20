import { useEffect, useRef, useState } from 'react';
import { announce, onStopAll } from '../../core/feedback';
import { grabFrame, useCamera } from '../../core/camera';
import { recognize } from '../../core/ocr';
import { canListen, listen } from '../../core/speech';
import { Icon } from '../../ui/Icon';
import { Big, Button, Card, Note, Screen, Segmented } from '../../ui/kit';
import { amountWords, findStepTarget, findTarget, findUpiDetails, groupLines, Line, nextStepIndex, positionWords, privatePrompt, Workflow, WORKFLOWS } from './kiosk';
import { useVoiceActions } from '../../core/voice';
import { navigate } from '../../core/nav';
import { isRehearsal } from '../../core/rehearsal';

const PRIVATE_SCREEN = 'Camera stopped. This may be a private screen. Return to a sample kiosk before continuing.';

export function KioskScreen() {
  const [tab, setTab] = useState<'task' | 'find'>('task');
  const checkout=()=>navigate(isRehearsal()?'/pay':'/checkout');
  useVoiceActions('', [
    { say: ['scan and pay', 'pay at kiosk', 'kiosk payment', 'type and pay'], run: checkout },
    { say: ['find button'], run: () => setTab('find') },
    { say: ['kiosk task','guided tasks'],run:()=>setTab('task') }
  ]);
  return (
    <Screen title="Kiosk & pay" subtitle="Find a button or choose a checkout method" tone="visual" icon="card">
      <Button kind="primary" big icon="card" onClick={checkout}>{isRehearsal()?'Practice checkout':'Scan & pay'}</Button>
      <Segmented label="Task" value={tab} onChange={setTab} options={[{ value: 'task', label: 'Kiosk task' }, { value: 'find', label: 'Find button' }]} />
      <Note>Use a sample kiosk. Keep private details and sign-in screens out of view.</Note>
      {tab === 'task' ? <GuidedTask /> : <FindButton />}
    </Screen>
  );
}

/* Automated workflow: rescans every few seconds, says where to press for each step, advances by itself. */
function GuidedTask() {
  const cam = useCamera('environment');
  const [wf, setWf] = useState<Workflow | null>(null);
  const [step, setStep] = useState(0);
  const [status, setStatus] = useState('');
  const stepRef = useRef(0);
  const said = useRef<{ key: string; at: number }>({ key: '', at: 0 });
  stepRef.current = step;

  const begin = async (w: Workflow) => {
    setWf(w); setStep(0); setStatus(''); said.current = { key: '', at: 0 };
    announce(`${w.title}. Point the phone at the kiosk screen. Step 1: ${w.steps[0].say}.`);
    if (!cam.running) await cam.start('environment');
  };
  const end = () => { setWf(null); cam.stop(); setStatus(''); announce('Task ended.'); };
  useEffect(() => onStopAll(() => { setWf(null); setStatus(''); }), []);
  const go = (to: number) => {
    if (!wf) return;
    const i = Math.max(0, Math.min(wf.steps.length - 1, to));
    setStep(i); said.current = { key: '', at: 0 };
    announce(`Step ${i + 1} of ${wf.steps.length}: ${wf.steps[i].say}.`);
  };

  useEffect(() => {
    if (!wf || !cam.running) return;
    let stop = false;
    const job=new AbortController();
    const loop = async () => {
      while (!stop) {
        const v = cam.videoRef.current;
        if (v && v.videoWidth) {
          try {
            const frame = grabFrame(v, 1600);
            const stepAtCapture=stepRef.current;
            const r = await recognize(frame, 'eng',{signal:job.signal});
            if (stop || !v.srcObject) break;
            if (privatePrompt(r.text)) {
              cam.stop();
              setWf(null);
              setStatus(PRIVATE_SCREEN);
              announce(PRIVATE_SCREEN);
              break;
            }
            const ls = groupLines(r.words).filter((l) => l.text.length > 1 && l.confidence > 40);
            let i = stepRef.current;
            if(i!==stepAtCapture)continue;
            const advanced = nextStepIndex(wf, i, ls);
            if (advanced !== i) { i = advanced; setStep(i); said.current = { key: '', at: 0 }; }
            const st = wf.steps[i];
            const hit = findStepTarget(st, ls);
            if (hit) {
              const where = positionWords(hit.line, frame.width, frame.height);
              const key = `${i}-${hit.line.text}-${where}`;
              let msg = `Step ${i + 1} of ${wf.steps.length}: press “${hit.line.text}”, ${where} of the screen.`;
              if (st.readAmount) { const a = findUpiDetails(r.text).amount; if (a) msg += ` Amount shown: ${amountWords(a)}. Check it before you press.`; }
              if (i === wf.steps.length - 1) msg = `${st.say}. ${hit.line.text} is ${where}. Task complete.`;
              setStatus(msg);
              if (key !== said.current.key || Date.now() - said.current.at > 15000) { said.current = { key, at: Date.now() }; announce(msg); }
              if (i === wf.steps.length - 1) { cam.stop(); break; }
            } else setStatus(ls.length ? `Step ${i + 1}: ${st.say}. I can't see that button yet. Hold the phone steady towards the screen.` : 'I cannot read the screen. Move closer and avoid glare.');
          } catch {
            if(!stop)setStatus('Unable to read this screen. Keep the camera steady while I retry.');
          }
        }
        await new Promise((r) => setTimeout(r, 3000));
      }
    };
    void loop();
    return () => { stop = true;job.abort(); };
  }, [wf, cam.running]); // eslint-disable-line

  useVoiceActions('', [
    { say: ['hospital', 'hospital check in','hospital check-in', 'check in','registration'], run: () => void begin(WORKFLOWS[0]) },
    { say: ['ticket', 'ticket machine'], run: () => void begin(WORKFLOWS[2]) },
    { say: ['next step', 'done', 'pressed'], run: () => go(step + 1) },
    { say: ['previous step', 'go back a step'], run: () => go(step - 1) },
    { say: ['repeat step','repeat instructions'],run:()=>{if(wf)announce(status||wf.steps[step].say);} },
    { say: ['retry camera'],run:()=>{if(wf&&!cam.running)void cam.start('environment');} },
    { say: ['end task', 'cancel task', 'stop task','stop camera'], run: end }
  ]);

  if (!wf) {
    return (
      <>
        <Card>
          {status && <p role="status">{status}</p>}
          <h2 className="card-title">Choose what you are doing</h2>
          <div className="phrase-grid">
            {WORKFLOWS.filter((w) => w.id !== 'payment').map((w) => <button key={w.id} className="phrase" onClick={() => void begin(w)}>{w.title}<br /><span className="muted small">{w.steps.length} steps</span></button>)}
          </div>
        </Card>
        <Note>Riri reads the kiosk screen every few seconds and tells you which button to press and where. You press it; Riri notices when the screen changes and moves to the next step.</Note>
      </>
    );
  }
  return (
    <>
      <Card className="camera-card">
        <div className="camera"><video ref={cam.videoRef} playsInline muted aria-hidden /></div>
        <ol className="wf-steps">
          {wf.steps.map((s, i) => <li key={i} className={i === step ? 'on' : i < step ? 'done' : ''}>{s.say}</li>)}
        </ol>
        {status && <Big>{status}</Big>}
      </Card>
      {cam.error && <><Note kind="warn">{cam.error}</Note><Button onClick={()=>void cam.start('environment')}>Retry camera</Button></>}
      <div className="button-row">
        <Button icon="back" onClick={() => go(step - 1)} label="Previous step" />
        <Button kind="primary" big onClick={() => go(step + 1)}>I pressed it, next step</Button>
        <Button kind="ghost" onClick={end}>End task</Button>
      </div>
    </>
  );
}

function FindButton() {
  const cam = useCamera('environment');
  const [busy, setBusy] = useState(false);
  const [lines, setLines] = useState<Line[]>([]);
  const [size, setSize] = useState({ w: 1, h: 1 });
  const [target, setTarget] = useState('');
  const [answer, setAnswer] = useState('');
  const [hit, setHit] = useState<Line | null>(null);
  const snap = useRef<HTMLCanvasElement>(null);
  const generation = useRef(0);
  const job=useRef<AbortController|null>(null);
  const reset = () => {
    generation.current++;
    job.current?.abort();job.current=null;
    setBusy(false); setAnswer(''); setLines([]); setHit(null);
    if (snap.current) snap.current.width = 0;
  };
  useEffect(() => {
    const unsubscribe = onStopAll(reset);
    return () => { generation.current++;job.current?.abort(); unsubscribe(); };
  }, []);

  const scan = async (immediate=false,requested=target) => {
    if(busy)return;
    const v = cam.videoRef.current;
    reset();
    const current = generation.current;
    setBusy(true);
    try {
      if(!cam.running&&(!await cam.start()||!immediate))return;
      if(current!==generation.current||!v?.srcObject)return;
      announce('Scanning the screen. Hold still.');
      const frame = grabFrame(v, 1800);
      job.current=new AbortController();
      const r = await recognize(frame, 'eng',{signal:job.current.signal});
      if (current !== generation.current || !v.srcObject) return;
      if (privatePrompt(r.text)) {
        cam.stop(); setAnswer(PRIVATE_SCREEN); announce(PRIVATE_SCREEN);
        return;
      }
      const ls = groupLines(r.words).filter((l) => l.text.length > 1 && l.confidence > 40);
      setLines(ls); setSize({ w: frame.width, h: frame.height });
      const c = snap.current;
      if (c) { c.width = frame.width; c.height = frame.height; c.getContext('2d')!.drawImage(frame, 0, 0); }
      const a = ls.length ? `I can read ${ls.length} labels. Say or type the one you want, or tap a label below.` : 'I could not read the screen. Move closer, avoid glare, and try again.';
      if (requested) locate(requested, ls, frame.width, frame.height);
      else {setAnswer(a);announce(a);}
    } catch {
      if (current === generation.current) setAnswer('Scan failed. Try again with the screen in focus.');
    } finally {
      if (current === generation.current) setBusy(false);
    }
  };

  const locate = (t: string, ls = lines, w = size.w, h = size.h) => {
    if (!t.trim()) return;
    const f = findTarget(t, ls);
    if (!f) { const a = `I cannot see “${t}” on this screen. Scan again or try another word.`; setAnswer(a); announce(a); setHit(null); return; }
    if(f.ambiguous){const a='I found more than one similar label. Try a more specific name or scan a closer view.';setAnswer(a);announce(a);setHit(null);return;}
    const where = positionWords(f.line, w, h);
    const a = `“${f.line.text}” is ${where} of the screen.${f.ambiguous ? ' There is a similar label too, so check before pressing.' : ''}`;
    setAnswer(a); setHit(f.line); announce(a);
    const c = snap.current;
    if (c) { const ctx = c.getContext('2d')!; ctx.strokeStyle = '#ff3b30'; ctx.lineWidth = Math.max(4, w / 150); ctx.strokeRect(f.line.x0 - 6, f.line.y0 - 6, f.line.x1 - f.line.x0 + 12, f.line.y1 - f.line.y0 + 12); }
  };

  useVoiceActions('', [
    { say: ['scan', 'scan screen', 'scan again', 'read screen'], run: () => void scan(true) },
    { say: ['cancel scan','stop camera'],run:()=>{reset();cam.stop();} },
    { say: ['find','find button', 'where is', 'where do i press', 'press'],acceptsRest:true, run: (rest) => {
      if(rest){setTarget(rest);if(lines.length)locate(rest);else void scan(true,rest);}
    } },
    { say: ['list buttons', 'read labels', 'what can you see'], run: () => announce(lines.length ? `Labels: ${lines.slice(0, 8).map((l) => l.text).join(', ')}.` : 'Say scan first.') }
  ]);

  return (
    <>
      <Card className="camera-card">
        <div className="camera">
          <video ref={cam.videoRef} playsInline muted aria-hidden style={{ display: lines.length && !busy ? 'none' : undefined }} />
          <canvas ref={snap} className="snapshot" style={{ display: lines.length && !busy ? 'block' : 'none' }} aria-hidden />
          {!cam.running && !lines.length && <div className="camera-idle"><p>Hold the phone 30–50 cm from the kiosk screen.</p></div>}
        </div>
      </Card>
      {cam.error && <Note kind="warn">{cam.error}</Note>}
      <Button kind="primary" big icon="camera" onClick={()=>void scan()} disabled={busy}>{busy ? 'Scanning…' : cam.running ? (lines.length ? 'Scan again' : 'Scan the screen') : 'Open camera'}</Button>
      {(busy||cam.running)&&<Button onClick={()=>{reset();cam.stop();}}>{busy?'Cancel scan':'Stop camera'}</Button>}
      <Card>
        <form className="ask-row" onSubmit={(e) => { e.preventDefault();if(lines.length)locate(target);else if(target.trim())void scan(true); }}>
          <input value={target} onChange={(e) => setTarget(e.target.value)} placeholder="Which button? e.g. Registration" aria-label="Button to find" />
          {canListen() && <button type="button" className="mic" aria-label="Say the button" onClick={() => listen({ onText: (t, final) => { setTarget(t); if (final) locate(t); } })}><Icon name="mic" size={24} /></button>}
        </form>
        <Button disabled={!target.trim()||busy} onClick={()=>{if(lines.length)locate(target);else void scan(true);}}>Locate button</Button>
        {answer && <Big>{answer}</Big>}
        {lines.length > 0 && (
          <div className="chips">
            {lines.slice(0, 12).map((l, i) => <button key={i} className={`chip ${hit === l ? 'chip-on' : ''}`} onClick={() => { setTarget(l.text); locate(l.text); }}>{l.text}</button>)}
          </div>
        )}
      </Card>
      <Note>Riri tells you where a label is; you press it yourself. After pressing, scan again to read the next screen.</Note>
    </>
  );
}
