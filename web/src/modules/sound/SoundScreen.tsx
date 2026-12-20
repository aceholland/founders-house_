import { useEffect, useRef, useState } from 'react';
import { announce, feedback, FeedbackEvent, onStopAll, Priority, useCaption } from '../../core/feedback';
import { monitorSounds, type SoundFrame } from './useRoadAlerts';
import { updateProfile, useProfile } from '../../core/profile';
import { canListen, listen, Listener } from '../../core/speech';
import { ownResource, type ResourceOwner } from '../../core/resources';
import { navigate } from '../../core/nav';
import { Icon } from '../../ui/Icon';
import { Big, Button, Card, Field, More, Note, Pill, Screen, Segmented, Slider, Toggle } from '../../ui/kit';
import { CustomSound, goodExample, matchCustom, SOUND_TYPES, SoundAlerts, SoundMode, SoundLevels, typesFor } from './alerts';
import { SoundOutput } from './focus';
import { requestLiveCaptions } from '../sign/conversation';
import { requestVoiceControl, useVoiceActions } from '../../core/voice';
import { alertWords, useAlertWords, useKeywordAlerts } from '../../core/keywords';
import { KeywordField } from '../../ui/KeywordField';

const SOUNDS_KEY = 'guide.sounds.v1';
function loadSounds(): CustomSound[] { try { return JSON.parse(localStorage.getItem(SOUNDS_KEY) ?? '[]'); } catch { return []; } }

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
  const [recording, setRecording] = useState(false);
  const [teachMsg, setTeachMsg] = useState('');
  const owner = useRef<ResourceOwner | null>(null);
  const captureTimer = useRef<number>();
  const wordAlerts = useKeywordAlerts('name');
  const words = useAlertWords();
  const [hornEnabled, setHornEnabled] = useState(true);
  const rehearsalTimer = useRef<number>();
  const [rehearsal, setRehearsal] = useState('');
  const alerts = useRef(new SoundAlerts());
  const [output] = useState(()=>new SoundOutput('sound'));
  const [levels,setLevels]=useState<SoundLevels>({});
  const captureNext = useRef(false);
  const nameRec = useRef<Listener | null>(null);
  const customUntil = useRef<{ name: string; until: number } | null>(null);
  const lastKeys = useRef('');
  const live = useRef({ mode, sens: p.sensitivity, sounds, hornEnabled, levels });
  live.current = { mode, sens: p.sensitivity, sounds, hornEnabled, levels };

  const clearSession = () => {
    owner.current = null;
    lastKeys.current = '';
    customUntil.current = null;
    captureNext.current = false;
    clearTimeout(captureTimer.current);
    setRecording(false); setTeach(null); setTeachMsg(''); setLoading(false); setRunning(false); setLevel(0);
    output.clear();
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
    wordAlerts.clear();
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
    const off = onStopAll(()=>{stopEverything();setTop([]);setHistory([]);setStartedAt(null);});
    return () => { off(); stopEverything(); };
  }, []);

  const analyse = ({scores, vec, rms}: SoundFrame) => {
    setLevel(Math.min(1, Math.max(0, (20 * Math.log10(rms + 1e-8) + 60) / 50)));
    setTop(Object.entries(scores).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, score]) => ({ name, score })));

    if (captureNext.current) {
      captureNext.current = false;setRecording(false);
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
    const events: FeedbackEvent[] = alerts.current.classify(scores, sens, now, m,live.current.levels)
      .filter(e => e.key !== 'horn' || live.current.hornEnabled);
    const custom = matchCustom(vec, learned);
    if (custom) customUntil.current = { name: custom.sound.name, until: now + 2500 };
    if (customUntil.current && customUntil.current.until > now) {
      events.push({ key: `custom-${customUntil.current.name}`, priority: Priority.WARNING, message: `${customUntil.current.name}`, risk: 0.5, haptic: 'custom' });
    }
    output.update(events,now);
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
    if (p.voiceControl) requestVoiceControl(false);
    const input = ownResource('microphone', {exclusive:true});
    owner.current = input;
    input.cleanup(clearSession);
    if (!input.active) return;
    setError(''); setLoading(true);
    await monitorSounds(input, analyse, setError);
    if (!input.active) return;
    setRunning(true); setStartedAt(Date.now()); setFalseAlarms(0); setHistory([]); setLoading(false);
    announce('Listening for sounds. Voice commands are off. Use Stop all to end.');
  };

  const toggleName = (on: boolean) => {
    if (on) { stop(); clearExample(); }
    wordAlerts.clear();
    nameRec.current?.stop();
    setNameOn(on);
    feedback.clear('name');
    if (!on) return;
    if (p.wakeName.trim().length < 2 && !alertWords(words).length) {
      setError('Add a name or an alert word, then turn on spoken alerts.'); setNameOn(false); return;
    }
    setError('');
    nameRec.current = listen({
      continuous: true,
      onText: (text, final) => {
        if (!final) return;
        const msg = wordAlerts.check(text);
        if (msg) setHistory(h => [{ msg, at: Date.now(), priority: Priority.WARNING }, ...h].slice(0, 20));
      },
      onEnd: () => { wordAlerts.clear(); setNameOn(false); },
      onError: (m) => { setError(m); setNameOn(false); }
    });
  };

  const saveSound = () => {
    if (!teach || teach.examples.length < 3 || !teach.name.trim()) return;
    const next = [...sounds, { id: Math.random().toString(36).slice(2, 9), name: teach.name.trim(), examples: teach.examples }];
    try{localStorage.setItem(SOUNDS_KEY,JSON.stringify(next));}
    catch{setTeachMsg('Could not save the examples. Check your phone storage, then try again.');return;}
    setSounds(next);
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
    { say: ['name alert on', 'start name alerts', 'start word alerts'], run: () => toggleName(true) },
    { say: ['name alert off'], run: () => toggleName(false) },
    { say: ['try horn','sample horn'],run:()=>example('horn') },
    { say: ['try siren','sample siren'],run:()=>example('siren') },
    { say: ['switch to live captions'],run:()=>{if(nameOn)toTalk();else announce('Open Talk and start captions with permission.');} }
  ]);

  const toTalk=()=>{
    if(!nameOn)return;
    stopEverything();
    requestLiveCaptions();
  };
  const hours = startedAt ? (Date.now() - startedAt) / 3600000 : 0;
  const active = caption.event && (SOUND_TYPES.some((t) => t.id === caption.event!.key) || caption.event.key.startsWith('custom') || caption.event.key.startsWith('name')) ? caption.event : null;

  return (
    <Screen title="Sound alerts" subtitle="Horns, sirens, alarms, doorbell and your name" tone="hearing" icon="bell">
      <Card className={`sound-panel ${active ? (active.priority === Priority.DANGER ? 'flash-danger' : 'flash-warn') : ''}`}>
        <div className="sound-visual" aria-hidden>
          <Icon name={active ? 'alert' : running ? 'wave' : 'ear'} size={44} />
        </div>
        <Big>{active ? active.message : rehearsal || (running ? 'Listening…' : nameOn ? 'Listening for spoken words' : 'Not listening')}</Big>
        {active && running && <Button onClick={()=>output.dismiss(active.key)}>Quiet this sound for 5 seconds</Button>}
        {nameOn && <Button big icon="chat" onClick={toTalk}>Switch to live captions</Button>}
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
        <h2 className="card-title">Environmental sounds</h2>
        <p className="muted small">Start listening runs YAMNet on this device for sounds such as horns. Starting turns off voice control and spoken alerts. Use Stop all to end.</p>
        <div className="row-wrap">
          <span className="row-label">Where are you?</span>
          <Segmented label="Mode" value={mode} onChange={setMode} options={[{ value: 'road', label: 'Road' }, { value: 'home', label: 'Home' }, { value: 'all', label: 'All' }]} />
        </div>
        <p className="muted small">{mode === 'road' ? 'Road mode: horns, sirens and shouting with strict thresholds, because wind and traffic can sound like sirens.' : mode === 'home' ? 'Home mode: alarms, doorbell, knocking, a crying baby and running water.' : 'Every supported sound.'}</p>
        {mode !== 'home' && <Toggle label="Vehicle horn alerts" hint="For this session in Road or All mode" checked={hornEnabled} onChange={setHornEnabled} />}
        <Slider label="Sensitivity" value={p.sensitivity} min={0} max={1} step={0.05} format={(v) => (v < 0.35 ? 'Fewer alerts' : v > 0.65 ? 'More alerts' : 'Balanced')} onChange={(v) => updateProfile({ sensitivity: v })} />
        <More title="Adjust individual sounds">
          <p className="muted small">These adjustments apply on this screen until you leave. Higher sensitivity can mean more false alarms.</p>
          {typesFor(mode).map(type=><Slider key={type.id} label={type.message} min={0} max={1} step={0.05}
            value={levels[type.id]??p.sensitivity} onChange={v=>setLevels(previous=>({...previous,[type.id]:v}))}
            format={v=>Math.round(v*100)+'%'}/>)}
          <Button onClick={()=>setLevels({})}>Use overall sensitivity</Button>
        </More>
      </Card>
      <Card>
        <h2 className="card-title">Spoken alerts</h2>
        <p className="muted small">Uses speech recognition instead of the sound detector. Say “stop all” to finish listening.</p>
        <Toggle label={`Alert when someone says “${p.wakeName || 'my name'}” or an alert word`} hint={canListen() ? p.offlineSpeech?'Using the offline speech model.':'Speech recognition may use an online service.' : 'Not supported in this browser.'} checked={nameOn} onChange={toggleName} />
        {nameOn && <p>Ask permission before switching to live captions. The microphone will listen for the next sentence. Earlier speech stays out of the conversation.</p>}
        {!!p.wakeName.trim() && (p.wakeName.trim().length<3||/^(?:hi|hey|yes|no|stop|hello|हाय|हाँ|नहीं|रुको)$/iu.test(p.wakeName.trim())) &&
          <Note kind="warn">This is short or common. Try a more distinctive name or phrase to reduce false alerts.</Note>}
        <KeywordField/>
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
              <Button kind="primary" icon="mic" onClick={() => { setRecording(true);setTeachMsg('Recording… play the sound now.'); clearTimeout(captureTimer.current); captureTimer.current = window.setTimeout(() => { captureNext.current = true; }, 1000); }} disabled={recording||teach.examples.length >= 3}>Record example {Math.min(3, teach.examples.length + 1)}</Button>
              <Button onClick={saveSound} disabled={teach.examples.length < 3 || !teach.name.trim()}>Save sound</Button>
              <Button kind="ghost" onClick={() => { clearTimeout(captureTimer.current); captureNext.current=false;setRecording(false); setTeach(null); setTeachMsg(''); }}>Cancel</Button>
            </div>
            {teachMsg && <p className="muted" role="status">{teachMsg}</p>}
          </div>
        )}
        {sounds.length > 0 && (
          <ul className="list">
            {sounds.map((s) => (
              <li key={s.id} className="list-row"><span>{s.name}</span>
                <button className="icon-btn" aria-label={`Delete ${s.name}`} onClick={() => {
                  const n=sounds.filter(row=>row.id!==s.id);
                  try{localStorage.setItem(SOUNDS_KEY,JSON.stringify(n));setSounds(n);customUntil.current=null;}
                  catch{setError('Could not delete this sound. Check device storage.');}
                }}><Icon name="trash" size={20} /></button>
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
