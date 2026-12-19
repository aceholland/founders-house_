import { useEffect, useRef, useState } from 'react';
import { announce } from '../../core/feedback';
import { grabFrame, useCamera } from '../../core/camera';
import { recognize } from '../../core/ocr';
import { canListen, listen, speak } from '../../core/speech';
import { Icon } from '../../ui/Icon';
import { Big, Button, Card, Field, Note, Screen, Segmented } from '../../ui/kit';
import { amountWords, findStepTarget, findTarget, findUpiDetails, groupLines, Line, nextStepIndex, positionWords, upiLink, VPA_RE, Workflow, WORKFLOWS } from './kiosk';
import { useVoiceActions } from '../../core/voice';

export function KioskScreen() {
  const [tab, setTab] = useState<'task' | 'find' | 'pay'>('task');
  return (
    <Screen title="Kiosk & pay" subtitle="Find a button or review a payment" tone="visual" icon="card">
      <Segmented label="Task" value={tab} onChange={setTab} options={[{ value: 'task', label: 'Guided task' }, { value: 'find', label: 'Find a button' }, { value: 'pay', label: 'Pay (UPI)' }]} />
      {tab === 'task' && <GuidedTask />}
      {tab === 'find' && <FindButton />}
      {tab === 'pay' && <Pay />}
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
    setWf(w); setStatus(''); setStep(0); said.current = { key: '', at: 0 };
    announce(`${w.title}. Point the phone at the kiosk screen. Step 1: ${w.steps[0].say}.`);
    if (!cam.running) await cam.start('environment');
  };
  const end = () => { setWf(null); cam.stop(); setStatus(''); announce('Task ended.'); };
  const go = (to: number) => {
    if (!wf) return;
    const i = Math.max(0, Math.min(wf.steps.length - 1, to));
    setStep(i); said.current = { key: '', at: 0 };
    announce(`Step ${i + 1} of ${wf.steps.length}: ${wf.steps[i].say}.`);
  };

  useEffect(() => {
    if (!wf || !cam.running) return;
    setStatus('Scanning the kiosk…');
    let stop = false;
    const loop = async () => {
      while (!stop) {
        const v = cam.videoRef.current;
        if (v && v.videoWidth) {
          try {
            const frame = grabFrame(v, 1600);
            const r = await recognize(frame, 'eng');
            if (stop) break;
            const ls = groupLines(r.words).filter((l) => l.text.length > 1 && l.confidence > 40);
            let i = stepRef.current;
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
            } else setStatus(ls.length ? `Step ${i + 1}: ${st.say}. I can't see that button yet. Hold the phone steady towards the screen.` : 'I cannot read the screen. Move closer and avoid glare.');
          } catch {
            if (!stop) {
              setStatus('');
              cam.fail('Could not scan the screen. Check offline files and retry.');
            }
            break;
          }
        }
        await new Promise((r) => setTimeout(r, 3000));
      }
    };
    void loop();
    return () => { stop = true; };
  }, [wf, cam.running]); // eslint-disable-line

  useVoiceActions('', [
    { say: ['hospital', 'hospital check in', 'check in'], run: () => void begin(WORKFLOWS[0]) },
    { say: ['pay at kiosk', 'kiosk payment'], run: () => void begin(WORKFLOWS[1]) },
    { say: ['ticket', 'ticket machine'], run: () => void begin(WORKFLOWS[2]) },
    { say: ['next step', 'done', 'pressed'], run: () => go(step + 1) },
    { say: ['previous step', 'go back a step'], run: () => go(step - 1) },
    { say: ['end task', 'cancel task', 'stop task'], run: end }
  ]);

  if (!wf) {
    return (
      <>
        <Card>
          <h2 className="card-title">Choose what you are doing</h2>
          <div className="phrase-grid">
            {WORKFLOWS.map((w) => <button key={w.id} className="phrase" onClick={() => void begin(w)}>{w.title}<br /><span className="muted small">{w.steps.length} steps</span></button>)}
          </div>
        </Card>
        <Note>Guide reads the kiosk screen every few seconds and tells you which button to press and where. You press it. Guide checks when the screen changes and moves to the next step.</Note>
      </>
    );
  }
  return (
    <>
      <Card className="camera-card">
        <div className="camera">
          <video ref={cam.videoRef} playsInline muted aria-hidden />
          {!cam.running && <div className="camera-idle"><p role="status">{cam.pending || 'Camera stopped.'}</p></div>}
        </div>
        <ol className="wf-steps">
          {wf.steps.map((s, i) => <li key={i} className={i === step ? 'on' : i < step ? 'done' : ''}>{s.say}</li>)}
        </ol>
        {cam.running && status && <Big>{status}</Big>}
      </Card>
      {cam.error && <div role="alert"><Note kind="warn">{cam.error}</Note></div>}
      {!cam.running && !cam.pending && <Button icon="camera" onClick={() => void cam.start()}>Restart camera</Button>}
      <div className="button-row">
        <Button icon="back" onClick={() => go(step - 1)} disabled={step === 0} label="Previous step" />
        {step < wf.steps.length - 1 && <Button kind="primary" big onClick={() => go(step + 1)}>Next step</Button>}
        <Button kind="danger" onClick={end}>{cam.pending ? 'Cancel' : 'End task'}</Button>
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

  const scan = async () => {
    if (busy || cam.pending) return;
    if (!cam.running && !(await cam.start())) return;
    const v = cam.videoRef.current;
    if (!v?.srcObject) return;
    const stream = v.srcObject;
    setBusy(true); setHit(null);
    announce('Scanning the screen. Hold still.');
    try {
      const frame = grabFrame(v, 1800);
      const r = await recognize(frame, 'eng');
      if (stream !== v.srcObject) return;
      const ls = groupLines(r.words).filter((l) => l.text.length > 1 && l.confidence > 40);
      setLines(ls); setSize({ w: frame.width, h: frame.height });
      const c = snap.current;
      if (c) { c.width = frame.width; c.height = frame.height; c.getContext('2d')!.drawImage(frame, 0, 0); }
      const a = ls.length ? `I can read ${ls.length} labels. Say or type the one you want, or tap a label below.` : 'I could not read the screen. Move closer, avoid glare, and try again.';
      setAnswer(a); announce(a);
      if (target) locate(target, ls, frame.width, frame.height);
    } catch {
      if (stream === v.srcObject) {
        setAnswer('Could not read the screen. Check offline files and retry.');
        announce('Could not read the screen. Check offline files and retry.');
      }
    } finally { setBusy(false); }
  };

  const locate = (t: string, ls = lines, w = size.w, h = size.h) => {
    if (!t.trim()) return;
    const f = findTarget(t, ls);
    if (!f) { const a = `I cannot see “${t}” on this screen. Scan again or try another word.`; setAnswer(a); announce(a); setHit(null); return; }
    const where = positionWords(f.line, w, h);
    const a = `“${f.line.text}” is ${where} of the screen.${f.ambiguous ? ' There is a similar label too, so check before pressing.' : ''}`;
    setAnswer(a); setHit(f.line); announce(a);
    const c = snap.current;
    if (c) { const ctx = c.getContext('2d')!; ctx.strokeStyle = '#ff3b30'; ctx.lineWidth = Math.max(4, w / 150); ctx.strokeRect(f.line.x0 - 6, f.line.y0 - 6, f.line.x1 - f.line.x0 + 12, f.line.y1 - f.line.y0 + 12); }
  };

  useVoiceActions('', [
    { say: ['scan', 'scan screen', 'scan again', 'read screen'], run: () => void scan() },
    { say: ['find', 'where is', 'where do i press', 'press'], run: (rest) => { if (rest) { setTarget(rest); locate(rest); } } },
    { say: ['list buttons', 'read labels', 'what can you see'], run: () => announce(lines.length ? `Labels: ${lines.slice(0, 8).map((l) => l.text).join(', ')}.` : 'Say scan first.') }
  ]);

  return (
    <>
      <Card className="camera-card">
        <div className="camera">
          <video ref={cam.videoRef} playsInline muted aria-hidden style={{ display: lines.length && !busy ? 'none' : undefined }} />
          <canvas ref={snap} className="snapshot" style={{ display: lines.length && !busy ? 'block' : 'none' }} aria-hidden />
          {!cam.running && !lines.length && <div className="camera-idle"><p role="status">{cam.pending || 'Hold the phone 30–50 cm from the kiosk screen.'}</p></div>}
        </div>
      </Card>
      {cam.error && <div role="alert"><Note kind="warn">{cam.error}</Note></div>}
      <div className="button-row">
        {!cam.pending && <Button kind="primary" big icon="camera" onClick={scan} disabled={busy}>{busy ? 'Scanning…' : lines.length ? 'Scan again' : 'Scan the screen'}</Button>}
        {(cam.pending || cam.running) && <Button kind="danger" icon="stop" onClick={() => { cam.stop(); setLines([]); setAnswer(''); }}>{cam.running ? 'Stop camera' : 'Cancel'}</Button>}
      </div>
      <Card>
        <form className="ask-row" onSubmit={(e) => { e.preventDefault(); locate(target); }}>
          <input value={target} onChange={(e) => setTarget(e.target.value)} placeholder="Which button? e.g. Registration" aria-label="Button to find" />
          <Button type="submit" disabled={!target.trim() || !lines.length}>Find</Button>
          {canListen() && <button type="button" className="mic" aria-label="Say the button" onClick={() => listen({ onText: (t, final) => { setTarget(t); if (final) locate(t); } })}><Icon name="mic" size={24} /></button>}
        </form>
        {answer && <Big>{answer}</Big>}
        {lines.length > 0 && (
          <div className="chips">
            {lines.slice(0, 12).map((l, i) => <button key={i} className={`chip ${hit === l ? 'chip-on' : ''}`} onClick={() => { setTarget(l.text); locate(l.text); }}>{l.text}</button>)}
          </div>
        )}
      </Card>
      <Note>Guide tells you where a label is. You press it yourself. After pressing, scan again to read the next screen.</Note>
    </>
  );
}

function Pay() {
  const cam = useCamera('environment');
  const [vpa, setVpa] = useState('');
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [stage, setStage] = useState<'edit' | 'review' | 'done'>('edit');
  const [practice, setPractice] = useState(true);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const valid = VPA_RE.test(vpa.trim()) && Number(amount) > 0 && Number(amount) <= 100000 && name.trim().length > 0;

  useVoiceActions('', [
    { say: ['review', 'review payment'], run: () => (valid ? review() : announce('Some details are missing. Say amount, then the number.')) },
    { say: ['confirm', 'yes confirm'], run: () => { if (stage === 'review' && practice) confirm(); else if (stage === 'review') announce('Use the confirmation button to open the UPI app.'); } },
    { say: ['amount'], run: (rest) => { if (stage === 'edit') setAmount(rest.replace(/[^0-9.]/g, '')); } },
    { say: ['practice mode'], run: () => setPractice(true) },
    { say: ['change details', 'edit'], run: () => setStage('edit') }
  ]);

  const scan = async () => {
    if (busy || cam.pending) return;
    if (!cam.running && !(await cam.start())) return;
    const v = cam.videoRef.current;
    if (!v?.srcObject) return;
    const stream = v.srcObject;
    setBusy(true);
    try {
      const r = await recognize(grabFrame(v), 'eng');
      if (stream !== v.srcObject) return;
      const d = findUpiDetails(r.text);
      if (d.vpa || d.amount || d.name) {
        setVpa(d.vpa || ''); setAmount(d.amount || ''); setName(d.name || '');
      }
      const found = [d.vpa && `UPI ID ${d.vpa}`, d.amount && `amount ${d.amount}`, d.name && `name ${d.name}`].filter(Boolean).join(', ');
      const m = found ? `Found ${found}. Check every detail before continuing.` : 'No labelled UPI details found. Type them instead.';
      setMsg(m); announce(m);
      cam.stop();
    } catch {
      if (stream === v.srcObject) {
        setMsg('Could not read this label. Check offline files or type the details.');
        announce('Could not read this label. Check offline files or type the details.');
      }
    } finally { setBusy(false); }
  };

  const review = () => {
    if (busy || cam.pending || !valid) return;
    cam.stop();
    setStage('review');
    speak(`Please confirm. Pay ${amountWords(amount)} to ${name}, UPI ID ${vpa.split('').join(' ')}.`, { interrupt: true, force: true });
  };

  const confirm = () => {
    if (!valid || stage !== 'review') return;
    if (practice) {
      setStage('done');
      announce(`Practice complete. No money moved. In a real payment your UPI app would now ask for your PIN.`);
      return;
    }
    setStage('done');
    announce('Opening your UPI app. Check the amount again there and enter your PIN only if it is correct.');
    location.href = upiLink(vpa.trim(), name.trim(), amount, note);
  };

  if (stage === 'review') {
    return (
      <Card className="review">
        <h2 className="card-title">Check before paying</h2>
        <dl className="review-list">
          <dt>Pay</dt><dd className="amount">₹{Number(amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</dd>
          <dt>To</dt><dd>{name}</dd>
          <dt>UPI ID</dt><dd className="mono">{vpa}</dd>
          {note && <><dt>Note</dt><dd>{note}</dd></>}
        </dl>
        <p className="muted small">{practice ? 'Practice mode: nothing will be sent.' : 'This opens your UPI app. Your bank asks for the PIN there.'}</p>
        <div className="button-row">
          <Button kind="ghost" onClick={() => setStage('edit')}>Change details</Button>
          <Button kind="primary" big onClick={confirm}>{practice ? 'Confirm (practice)' : 'Yes, open UPI app'}</Button>
        </div>
      </Card>
    );
  }

  if (stage === 'done') {
    return (
      <Card>
        <Big>{practice ? 'Practice complete. No money moved.' : 'Open your UPI app to verify the payment status.'}</Big>
        <Button onClick={() => { setStage('edit'); setAmount(''); setVpa(''); setName(''); setNote(''); }}>Start again</Button>
      </Card>
    );
  }

  return (
    <>
      <Card>
        <Segmented label="Mode" value={practice ? 'practice' : 'real'} onChange={(v) => setPractice(v === 'practice')}
          options={[{ value: 'practice', label: 'Practice' }, { value: 'real', label: 'Real payment' }]} />
        {!practice && <Note kind="warn">Real payments open your UPI app. Guide never sees your PIN. Never use this for demos.</Note>}
        <Field label="UPI ID" value={vpa} onChange={setVpa} placeholder="name@bank" />
        <Field label="Payee name" value={name} onChange={setName} />
        <Field label="Amount (₹)" value={amount} onChange={setAmount} inputMode="decimal" />
        <Field label="Note (optional)" value={note} onChange={setNote} />
        {vpa && !VPA_RE.test(vpa.trim()) && <p className="error small">That does not look like a UPI ID.</p>}
        <div className="button-row">
          <Button kind="primary" big onClick={review} disabled={!valid || busy || !!cam.pending}>Review payment</Button>
          {!cam.pending && <Button icon="camera" onClick={scan} disabled={busy}>{busy ? 'Reading…' : 'Read a payment label'}</Button>}
          {(cam.pending || cam.running) && <Button kind="danger" icon="stop" onClick={cam.stop}>{cam.running ? 'Stop camera' : 'Cancel'}</Button>}
        </div>
        {cam.pending && <p role="status">{cam.pending}</p>}
        {cam.error && <div role="alert"><Note kind="warn">{cam.error}</Note></div>}
        <div className="camera small-cam" hidden={!cam.running && !cam.pending}><video ref={cam.videoRef} playsInline muted aria-hidden /></div>
        {msg && <p className="muted" role="status">{msg}</p>}
      </Card>
      <Note>Payments need a security review before real use. Guide reads details aloud and asks you to confirm twice. Your UPI app and bank do the actual authorisation.</Note>
    </>
  );
}
