import { useEffect, useRef, useState } from 'react';
import { announce, feedback, FeedbackEvent, onStopAll, Priority, useCaption } from '../../core/feedback';
import { audioClassifier } from '../../core/models';
import { updateProfile, useProfile } from '../../core/profile';
import { canListen, listen, Listener } from '../../core/speech';
import { ownResource, type ResourceOwner } from '../../core/resources';
import { navigate } from '../../core/nav';
import { Icon } from '../../ui/Icon';
import { Big, Button, Card, Field, More, Note, Pill, Screen, Segmented, Slider, Toggle } from '../../ui/kit';
import { CustomSound, goodExample, matchCustom, SOUND_TYPES, SoundAlerts, SoundMode } from './alerts';
import { useVoiceActions } from '../../core/voice';

const SOUNDS_KEY = 'guide.sounds.v1';
function loadSounds(): CustomSound[] { try { return JSON.parse(localStorage.getItem(SOUNDS_KEY) ?? '[]'); } catch { return []; } }

function fold(s: string) { return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{M}\p{N} ]/gu, ' '); }

interface Session { ctx: AudioContext; stream: MediaStream; proc: ScriptProcessorNode; timer: number }

export function SoundScreen() {
  const p = useProfile();
  const caption = useCaption();
  const [mode, setMode] = useState<SoundMode>('all');
  const [running, setRunning] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [level, setLevel] = useState(0);
  const [top, setTop] = useState<{ name: string; score: number }[]>([]);
  const [history, setHistory] = useState<{ msg: string; at: number; priority: Priority }[]>([]);
  const [falseAlarms, setFalseAlarms] = useState(0);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [nameOn, setNameOn] = useState(false);
  const [sounds, setSounds] = useState<CustomSound[]>(loadSounds);
  const [teach, setTeach] = useState<{ name: string; examples: number[][] } | null>(null);
  const [teachMsg, setTeachMsg] = useState('');
  const session = useRef<Session | null>(null);
  const owner = useRef<ResourceOwner | null>(null);
  const captureTimer = useRef<number>();
  const nameTimer = useRef<number>();
  const rehearsalTimer = useRef<number>();
  const [rehearsal, setRehearsal] = useState('');
  const alerts = useRef(new SoundAlerts());
  const ring = useRef<Float32Array>(new Float32Array(0));
  const write = useRef(0);
  const lastVector = useRef<{ v: number[]; scores: Record<string, number> } | null>(null);
  const captureNext = useRef(false);
  const nameRec = useRef<Listener | null>(null);
  const nameUntil = useRef(0);
  const customUntil = useRef<{ name: string; until: number } | null>(null);
  const lastKeys = useRef('');
  const live = useRef({ mode, sens: p.sensitivity, sounds });
  live.current = { mode, sens: p.sensitivity, sounds };

  const clearSession = () => {
    session.current = null;
    owner.current = null;
    lastKeys.current = '';
    customUntil.current = null;
    lastVector.current = null;
    captureNext.current = false;
    clearTimeout(captureTimer.current);
    ring.current = new Float32Array(0);
    setTeach(null); setTeachMsg(''); setLoading(false); setRunning(false); setLevel(0);
    feedback.clear('sound');
    alerts.current.reset();
  };
  const stop = () => owner.current?.release();
  const clearExample = () => {
    clearTimeout(rehearsalTimer.current);
    feedback.clear('example');
    setRehearsal('');
  };
  const stopEverything = () => {
    stop();
    nameRec.current?.stop(); nameRec.current = null;
    clearTimeout(nameTimer.current);
    setNameOn(false); feedback.clear('name');
    clearExample();
  };
  const example = (id: 'horn'|'siren'|'name') => {
    stopEverything();
    setError('');
    const type = SOUND_TYPES.find(x=>x.id===id);
    const message = 'Example · ' + (type?.message ?? (p.wakeName.trim() || 'Asha') + ', please come to reception.');
    setRehearsal(message);
    feedback.replace('example', [{key:'sample-'+id,message,priority:Priority.WARNING,risk:0.4,haptic:type?.haptic ?? 'name'}]);
    rehearsalTimer.current = window.setTimeout(clearExample, 5500);
  };

  useEffect(() => {
    const off = onStopAll(stopEverything);
    return () => { off(); stopEverything(); };
  }, []);

  const analyse = async () => {
    const s = session.current;
    if (!s) return;
    const clf = await audioClassifier();
    if (session.current !== s) return;
    const n = ring.current.length;
    const win = new Float32Array(n);
    const w = write.current;
    win.set(ring.current.subarray(w), 0);
    win.set(ring.current.subarray(0, w), n - w);
    let sum = 0;
    for (let i = 0; i < n; i++) sum += win[i] * win[i];
    const rms = Math.sqrt(sum / n);
    setLevel(Math.min(1, Math.max(0, (20 * Math.log10(rms + 1e-8) + 60) / 50)));
    const results = clf.classify(win, s.ctx.sampleRate);
    const scores: Record<string, number> = {};
    const vec = new Array(521).fill(0);
    for (const r of results) for (const c of r.classifications[0]?.categories ?? []) {
      const name = c.categoryName ?? c.displayName ?? '';
      scores[name] = Math.max(scores[name] ?? 0, c.score);
      if (c.index >= 0 && c.index < 521) vec[c.index] = Math.max(vec[c.index], c.score);
    }
    lastVector.current = { v: vec, scores };
    setTop(Object.entries(scores).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, score]) => ({ name, score })));

    if (captureNext.current) {
      captureNext.current = false;
      setTeach((t) => {
        if (!t) return t;
        if (!goodExample(scores) || rms < 0.005) { setTeachMsg('That was too quiet. Play the sound again, closer to the phone.'); return t; }
        const ex = [...t.examples, vec];
        setTeachMsg(ex.length < 3 ? `Example ${ex.length} of 3 saved. Play it again.` : 'Three examples saved. Press "Save sound".');
        return { ...t, examples: ex };
      });
    }

    const now = performance.now();
    const { mode: m, sens, sounds: learned } = live.current;
    const events: FeedbackEvent[] = alerts.current.classify(scores, sens, now, m);
    const custom = matchCustom(vec, learned);
    if (custom) customUntil.current = { name: custom.sound.name, until: now + 2500 };
    if (customUntil.current && customUntil.current.until > now) {
      events.push({ key: `custom-${customUntil.current.name}`, priority: Priority.WARNING, message: `${customUntil.current.name}`, risk: 0.5, haptic: 'custom' });
    }
    feedback.replace('sound', events);
    const keys = events.map((e) => e.key).sort().join(',');
    if (keys && keys !== lastKeys.current) {
      const fresh = events.filter((e) => !lastKeys.current.split(',').includes(e.key));
      if (fresh.length) setHistory((h) => [...fresh.map((e) => ({ msg: e.message, at: Date.now(), priority: e.priority })), ...h].slice(0, 20));
    }
    lastKeys.current = keys;
  };

  const start = async () => {
    if (owner.current) return;
    stopEverything();
    if (!navigator.mediaDevices?.getUserMedia || location.protocol === 'file:') {
      setError('Use the Android build for live alerts. The samples work without a microphone.'); return;
    }
    const input = ownResource('microphone', {exclusive:true});
    owner.current = input;
    input.cleanup(clearSession);
    if (!input.active) return;
    setError(''); setLoading(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true } });
      input.cleanup(() => stream.getTracks().forEach(track => track.stop()));
      if (!input.active) return;
      const ctx = new AudioContext();
      input.cleanup(() => { void ctx.close().catch(() => undefined); });
      const src = ctx.createMediaStreamSource(stream);
      const proc = ctx.createScriptProcessor(4096, 1, 1);
      ring.current = new Float32Array(Math.round(ctx.sampleRate * 0.975));
      write.current = 0;
      input.cleanup(() => { proc.onaudioprocess = null; proc.disconnect(); src.disconnect(); });
      proc.onaudioprocess = (e) => {
        const data = e.inputBuffer.getChannelData(0);
        const r = ring.current;
        for (let i = 0; i < data.length; i++) { r[write.current] = data[i]; write.current = (write.current + 1) % r.length; }
      };
      const mute = ctx.createGain();
      mute.gain.value = 0;
      src.connect(proc); proc.connect(mute); mute.connect(ctx.destination);
      await audioClassifier();
      if (!input.active) return;
      let busy = false;
      const timer = window.setInterval(() => {
        if (busy || !input.active) return;
        busy = true;
        analyse().catch(() => {
          if (input.active) { input.release(); setError('The sound model stopped. Try again or choose a sample.'); }
        }).finally(() => { busy = false; });
      }, 480);
      input.cleanup(() => clearInterval(timer));
      session.current = { ctx, stream, proc, timer };
      setRunning(true);
      setStartedAt(Date.now());
      setFalseAlarms(0);
      setHistory([]);
      announce('Listening for sounds.');
    } catch (e: any) {
      if (!input.active) return;
      input.release();
      setError(e?.name === 'NotAllowedError' ? 'Microphone permission was denied.' : `Listening could not start: ${e?.message ?? e}`);
    }
    setLoading(false);
  };

  const toggleName = (on: boolean) => {
    if (on) { stop(); clearExample(); }
    clearTimeout(nameTimer.current);
    nameRec.current?.stop();
    setNameOn(on);
    feedback.clear('name');
    if (!on) return;
    const name = fold(p.wakeName).trim();
    if (name.length < 2) { setError('Add your name first (below), then turn this on.'); setNameOn(false); return; }
    nameRec.current = listen({
      continuous: true,
      onText: (t) => {
        // Exact whole-word match only, so near-rhymes (for example "hawk" for "hark") do not trigger.
        const words = fold(t).split(/\s+/);
        const parts = name.split(/\s+/);
        if (words.some((_w, i) => parts.every((pt, j) => words[i + j] === pt)) && Date.now() > nameUntil.current) {
          nameUntil.current = Date.now() + 4000;
          feedback.replace('name', [{ key: `name-${Date.now()}`, priority: Priority.WARNING, message: 'Someone said your name', risk: 0.8, haptic: 'name' }]);
          setHistory((h) => [{ msg: 'Someone said your name', at: Date.now(), priority: Priority.WARNING }, ...h].slice(0, 20));
          nameTimer.current = window.setTimeout(() => feedback.clear('name'), 3500);
        }
      },
      onEnd: () => setNameOn(false),
      onError: (m) => { setError(m); setNameOn(false); }
    });
  };

  const saveSound = () => {
    if (!teach || teach.examples.length < 3 || !teach.name.trim()) return;
    const next = [...sounds, { id: Math.random().toString(36).slice(2, 9), name: teach.name.trim(), examples: teach.examples }];
    setSounds(next);
    localStorage.setItem(SOUNDS_KEY, JSON.stringify(next));
    setTeach(null); setTeachMsg('');
    announce(`Saved ${teach.name}. I will alert you when I hear it.`);
  };

  useVoiceActions('Sound alerts', [
    { say: ['start listening', 'start', 'listen'], run: () => { if (!running) void start(); } },
    { say: ['stop listening', 'pause'], run: stopEverything },
    { say: ['road mode', 'road'], run: () => setMode('road') },
    { say: ['home mode', 'indoors'], run: () => setMode('home') },
    { say: ['all sounds'], run: () => setMode('all') },
    { say: ['what do you hear', 'what can you hear'], run: () => announce(top.length ? `I hear ${top.map((t) => t.name).join(', ')}.` : 'Say start listening first.') },
    { say: ['name alert on'], run: () => toggleName(true) },
    { say: ['name alert off'], run: () => toggleName(false) }
  ]);

  const hours = startedAt ? (Date.now() - startedAt) / 3600000 : 0;
  const active = caption.event && (SOUND_TYPES.some((t) => t.id === caption.event!.key) || caption.event.key.startsWith('custom') || caption.event.key.startsWith('name')) ? caption.event : null;

  return (
    <Screen title="Sound alerts" subtitle="Horns, sirens, alarms, doorbell and your name" tone="hearing" icon="bell">
      <Card className={`sound-panel ${active ? (active.priority === Priority.DANGER ? 'flash-danger' : 'flash-warn') : ''}`}>
        <div className="sound-visual" aria-hidden>
          <Icon name={active ? 'alert' : running ? 'wave' : 'ear'} size={44} />
        </div>
        <Big>{active ? active.message : rehearsal || (running ? 'Listening…' : nameOn ? 'Listening for your name' : 'Not listening')}</Big>
        {running && <div className="meter" aria-label="Sound level"><span style={{ width: `${level * 100}%` }} /></div>}
        {running && top.length > 0 && <p className="muted small center">Hearing: {top.map((t) => `${t.name} ${Math.round(t.score * 100)}%`).join(' · ')}</p>}
      </Card>

      {error && <Note kind="warn">{error}</Note>}

      {running || loading || nameOn
        ? <Button kind="danger" big icon="stop" onClick={stopEverything}>Stop listening</Button>
        : <Button kind="primary" big icon="ear" onClick={start} disabled={loading}>{loading ? 'Starting…' : 'Start listening'}</Button>}

      <Card className="sample-alerts">
        <h2 className="card-title">Try a sample alert</h2>
        <p className="muted small">Practice with captions and vibration. This pauses the microphone.</p>
        <div className="chips">{(['horn','siren','name'] as const).map((id,i)=>
          <button type="button" className="chip" key={id} onClick={()=>example(id)}>{['Horn','Siren','My name'][i]}</button>)}</div>
        <Button icon="chat" onClick={()=>navigate('/trip?stage=talk')}>Practice at reception</Button>
      </Card>
      <Card>
        <div className="row-wrap">
          <span className="row-label">Where are you?</span>
          <Segmented label="Mode" value={mode} onChange={setMode} options={[{ value: 'road', label: 'Road' }, { value: 'home', label: 'Home' }, { value: 'all', label: 'All' }]} />
        </div>
        <p className="muted small">{mode === 'road' ? 'Road mode: horns, sirens and shouting with strict thresholds, because wind and traffic can sound like sirens.' : mode === 'home' ? 'Home mode: alarms, doorbell, knocking, a crying baby and running water.' : 'Every supported sound.'}</p>
        <Slider label="Sensitivity" value={p.sensitivity} min={0} max={1} step={0.05} format={(v) => (v < 0.35 ? 'Fewer alerts' : v > 0.65 ? 'More alerts' : 'Balanced')} onChange={(v) => updateProfile({ sensitivity: v })} />
        <Toggle label={`Alert when someone says “${p.wakeName || 'my name'}”`} hint={canListen() ? 'Uses the browser speech recogniser; it may need a connection.' : 'Not supported in this browser.'} checked={nameOn} onChange={toggleName} />
        <Field label="Your name" value={p.wakeName} onChange={v => { if (nameOn) toggleName(false); updateProfile({wakeName:v}); }} />
      </Card>

      <More title="Teach a new sound">
        {!teach ? (
          <>
            <p className="muted small">For example your own doorbell, a pressure cooker whistle or a microwave beep. Record it three times.</p>
            <Button icon="plus" onClick={() => setTeach({ name: '', examples: [] })} disabled={!running}>{running ? 'Teach a sound' : 'Start listening first'}</Button>
          </>
        ) : (
          <div className="stack">
            <Field label="Name of the sound" value={teach.name} onChange={(v) => setTeach({ ...teach, name: v })} placeholder="Pressure cooker" />
            <div className="button-row">
              <Button kind="primary" icon="mic" onClick={() => { setTeachMsg('Recording… play the sound now.'); clearTimeout(captureTimer.current); captureTimer.current = window.setTimeout(() => { captureNext.current = true; }, 1000); }} disabled={teach.examples.length >= 3}>Record example {Math.min(3, teach.examples.length + 1)}</Button>
              <Button onClick={saveSound} disabled={teach.examples.length < 3 || !teach.name.trim()}>Save sound</Button>
              <Button kind="ghost" onClick={() => { clearTimeout(captureTimer.current); captureNext.current=false; setTeach(null); setTeachMsg(''); }}>Cancel</Button>
            </div>
            {teachMsg && <p className="muted" role="status">{teachMsg}</p>}
          </div>
        )}
        {sounds.length > 0 && (
          <ul className="list">
            {sounds.map((s) => (
              <li key={s.id} className="list-row"><span>{s.name}</span>
                <button className="icon-btn" aria-label={`Delete ${s.name}`} onClick={() => { const n = sounds.filter((x) => x.id !== s.id); setSounds(n); localStorage.setItem(SOUNDS_KEY, JSON.stringify(n)); }}><Icon name="trash" size={20} /></button>
              </li>
            ))}
          </ul>
        )}
      </More>

      {history.length > 0 && (
        <Card>
          <div className="row-between"><h2 className="card-title">This session</h2><Pill>{history.length} alerts</Pill></div>
          <ul className="list">
            {history.map((h, i) => (
              <li key={i} className="list-row"><span><span className={`dot dot-${h.priority === Priority.DANGER ? 'danger' : h.priority === Priority.WARNING ? 'warn' : 'info'}`} />{h.msg}</span>
                <span className="muted small">{new Date(h.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span></li>
            ))}
          </ul>
          <div className="row-between">
            <Button kind="ghost" onClick={() => setFalseAlarms((n) => n + 1)}>That was a false alarm</Button>
            <span className="muted small">{falseAlarms} false · {hours > 0.01 ? `${(falseAlarms / hours).toFixed(1)} per hour` : 'measuring'}</span>
          </div>
        </Card>
      )}

      <Note>Each sound has its own vibration: siren long-short-long, horn short-long, alarm three pulses, doorbell ding-dong, knock three taps. Phone microphones can miss horns in strong wind.</Note>
    </Screen>
  );
}
