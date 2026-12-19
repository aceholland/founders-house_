import { useEffect, useRef, useState } from 'react';
import { announce, feedback, FeedbackEvent, onStopAll, Priority, useCaption } from '../../core/feedback';
import { canVibrate } from '../../core/haptics';
import { audioClassifier } from '../../core/models';
import { useRoute } from '../../core/nav';
import { updateProfile, useProfile } from '../../core/profile';
import { canListen, isSpeaking, listen, Listener } from '../../core/speech';
import { Icon } from '../../ui/Icon';
import { Big, Button, Card, Field, More, Note, Screen, Segmented, Slider, Toggle } from '../../ui/kit';
import { CustomSound, goodExample, matchCustom, SOUND_TYPES, SoundAlerts, SoundMode } from './alerts';
import { useVoiceActions } from '../../core/voice';
import { LocalMicrophone, measureInput } from './monitor';

const SOUNDS_KEY = 'guide.sounds.v1';
function loadSounds(): CustomSound[] {
  try {
    const saved: CustomSound[] = JSON.parse(localStorage.getItem(SOUNDS_KEY) ?? '[]');
    return saved.filter(s => typeof s?.name === 'string' && typeof s.id === 'string' &&
      s.examples?.length === 3 && s.examples.every(v => v.length === 521 && v.every(Number.isFinite)));
  } catch { return []; }
}

function fold(s: string) {
  return s.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
}

type Model = Awaited<ReturnType<typeof audioClassifier>>;
type Teaching = { name: string; examples: number[][] };
type Capture = { from: number; best?: { score: number; vector: number[] } };

export function SoundScreen() {
  const p = useProfile();
  const { params } = useRoute();
  const caption = useCaption();
  const [mode, setMode] = useState<SoundMode>('all');
  const [running, setRunning] = useState(false);
  const [stage, setStage] = useState('');
  const [error, setError] = useState('');
  const [level, setLevel] = useState(0);
  const [noSignal, setNoSignal] = useState(false);
  const [heard, setHeard] = useState('');
  const [history, setHistory] = useState<{ msg: string; at: number; priority: Priority }[]>([]);
  const [falseAlarms, setFalseAlarms] = useState(0);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [nameOn, setNameOn] = useState(false);
  const [sounds, setSounds] = useState<CustomSound[]>(loadSounds);
  const [teach, setTeach] = useState<Teaching | null>(null);
  const [teachMsg, setTeachMsg] = useState('');
  const [capturing, setCapturing] = useState(false);
  const session = useRef<LocalMicrophone | null>(null);
  const startTimer = useRef<number>();
  const alerts = useRef(new SoundAlerts());
  const capture = useRef<Capture | null>(null);
  const nameRec = useRef<Listener | null>(null);
  const nameGeneration = useRef(0);
  const nameTimer = useRef<number>();
  const nameUntil = useRef(0);
  const customUntil = useRef<{ name: string; until: number } | null>(null);
  const lastKeys = useRef('');
  const live = useRef({ mode, sens: p.sensitivity, sounds, teach });
  live.current = { mode, sens: p.sensitivity, sounds, teach };

  const showFailure = (message: string) => {
    setError(message);
    announce(message, { haptic: 'action' });
  };
  const stopName = () => {
    nameGeneration.current++;
    nameRec.current?.stop();
    nameRec.current = null;
    nameUntil.current = 0;
    window.clearTimeout(nameTimer.current);
    setNameOn(false);
    feedback.clear('name');
  };
  const cancelExample = () => {
    capture.current = null;
    setCapturing(false);
    setTeachMsg('');
  };
  const stop = () => {
    window.clearTimeout(startTimer.current);
    session.current?.stop();
    session.current = null;
    stopName();
    cancelExample();
    setStage('');
    setRunning(false);
    setLevel(0);
    setHeard('');
    setNoSignal(false);
    lastKeys.current = '';
    customUntil.current = null;
    alerts.current.reset();
    feedback.clear('sound');
  };

  useEffect(() => {
    const off = onStopAll(stop);
    const pause = () => {
      if (!document.hidden || (!session.current && !nameRec.current)) return;
      stop();
      setError('Paused when you left Guide. Start listening again when ready.');
    };
    document.addEventListener('visibilitychange', pause);
    return () => { off(); document.removeEventListener('visibilitychange', pause); stop(); };
  }, []);

  const analyse = (clf: Model, samples: Float32Array, rate: number) => {
    const { rms, percent } = measureInput(samples);
    const results = clf.classify(samples, rate);
    const scores: Record<string, number> = {};
    const vec = new Array<number>(521).fill(0);
    for (const c of results[0]?.classifications[0]?.categories ?? []) {
      const name = c.categoryName || c.displayName;
      if (name) scores[name] = Math.max(scores[name] ?? 0, c.score);
      if (c.index >= 0 && c.index < 521) vec[c.index] = Math.max(vec[c.index], c.score);
    }
    if (Object.keys(scores).length === 0) throw new Error('No sound categories returned');
    const now = performance.now();
    const strongest = Object.entries(scores).sort((a, b) => b[1] - a[1])[0];
    setHeard(strongest[1] >= 0.35 && strongest[0] !== 'Silence' ? strongest[0] : '');
    setLevel(percent);
    const { mode: m, sens, sounds: learned, teach: draft } = live.current;
    const usable = rms >= 0.005 && goodExample(scores);
    const pending = capture.current;
    if (pending && draft && now - pending.from >= 975) {
      const score = strongest[1] * Math.sqrt(rms);
      if (usable && score > (pending.best?.score ?? 0)) pending.best = { score, vector: vec };
      if (now - pending.from >= 4_000) {
        cancelExample();
        if (!pending.best) {
          setTeachMsg('No distinct sound. Move closer and play it again without speaking.');
        } else {
          const examples = [...draft.examples, pending.best.vector];
          setTeach({ ...draft, examples });
          setTeachMsg(examples.length < 3 ? 'Example ' + examples.length + ' of 3 captured.' : 'Ready to save.');
        }
      }
    }

    const events: FeedbackEvent[] = alerts.current.classify(scores, sens, now, m);
    const custom = usable && !pending ? matchCustom(vec, learned) : null;
    if (custom) customUntil.current = { name: custom.sound.name, until: now + 2500 };
    const match = customUntil.current;
    if (match && match.until > now && learned.some(s => s.name === match.name)) {
      events.push({ key: 'custom-' + match.name, priority: Priority.WARNING, message: match.name, risk: 0.5, haptic: 'custom' });
    }
    feedback.replace('sound', events);
    const previous = lastKeys.current.split(',');
    const fresh = events.filter(e => !previous.includes(e.key));
    if (fresh.length) setHistory(h => [...fresh.map(e => ({ msg: e.message, at: Date.now(), priority: e.priority })), ...h].slice(0, 20));
    lastKeys.current = events.map(e => e.key).join(',');
  };

  const start = () => {
    if (session.current) return;
    setError('');
    setStage('Allow microphone access');
    const mic = session.current = new LocalMicrophone();
    let model: Model;
    let first = true;
    let silence = 0;
    void mic.start(async () => {
      setStage('Loading sound recognition…');
      model = await audioClassifier();
      if (session.current !== mic) return;
      setStage('Checking the microphone…');
      setStartedAt(Date.now());
      setFalseAlarms(0);
      setHistory([]);
    }, (samples, rate) => {
      if (session.current !== mic) return;
      analyse(model, samples, rate);
      silence = samples.some(v => v !== 0) ? 0 : silence + 1;
      setNoSignal(silence >= 6);
      if (first) {
        first = false;
        setRunning(true);
        setStage('');
        if (!feedback.current) announce('Listening for sounds.', { haptic: 'action' });
      }
    }, message => {
      if (session.current !== mic) return;
      stop();
      showFailure(message);
    });
  };

  useEffect(() => {
    if (params.get('auto') !== '1') return;
    // StrictMode cancels its first effect before this task can request the mic.
    // Consume the shortcut once so reload and Back do not restart a stopped mic.
    startTimer.current = window.setTimeout(() => {
      const url = new URL(location.href);
      const [path, query] = url.hash.split('?');
      const current = new URLSearchParams(query);
      if (path !== '#/sound' || current.get('auto') !== '1') return;
      current.delete('auto');
      url.hash = path + (current.toString() ? '?' + current.toString() : '');
      window.history.replaceState(window.history.state, '', url);
      if (!document.hidden) start();
    }, 0);
    return () => window.clearTimeout(startTimer.current);
  }, [params]);

  const toggleName = (on: boolean) => {
    stopName();
    setError('');
    if (!on) return;
    const name = fold(p.wakeName);
    if (name.length < 2) { showFailure('Enter your full name or phrase first.'); return; }
    if (!canListen()) { showFailure('Offline name recognition is unavailable here. You can still use sound alerts.'); return; }
    const gen = nameGeneration.current;
    const parts = name.split(' ');
    setNameOn(true);
    const rec = listen({
      continuous: true,
      onText: (t, final) => {
        if (gen !== nameGeneration.current || !final || isSpeaking()) return;
        const words = fold(t).split(' ');
        if (words.some((_w, i) => parts.every((pt, j) => words[i + j] === pt)) && Date.now() > nameUntil.current) {
          nameUntil.current = Date.now() + 4000;
          feedback.replace('name', [{ key: 'name-' + Date.now(), priority: Priority.WARNING, message: 'Someone said your name', risk: 0.8, haptic: 'name' }]);
          setHistory(h => [{ msg: 'Someone said your name', at: Date.now(), priority: Priority.WARNING }, ...h].slice(0, 20));
          nameTimer.current = window.setTimeout(() => feedback.clear('name'), 3500);
        }
      },
      onEnd: () => { if (gen === nameGeneration.current) stopName(); },
      onError: message => { if (gen === nameGeneration.current) { stopName(); showFailure(message); } }
    });
    if (gen !== nameGeneration.current) rec?.stop();
    else if (rec) nameRec.current = rec;
    else { setNameOn(false); showFailure('Could not start name recognition. Check microphone access.'); }
  };

  const storeSounds = (next: CustomSound[]) => {
    try {
      localStorage.setItem(SOUNDS_KEY, JSON.stringify(next));
      setSounds(next);
      setError('');
      return true;
    } catch {
      showFailure('Could not update saved sounds. Check this browser’s storage settings.');
      return false;
    }
  };
  const saveSound = () => {
    if (!teach || teach.examples.length !== 3 || !teach.name.trim()) return;
    const name = teach.name.trim();
    if (sounds.some(s => fold(s.name) === fold(name))) {
      setTeachMsg('This name is already in use. Choose a different name.');
      return;
    }
    if (!storeSounds([...sounds, { id: Math.random().toString(36).slice(2, 9), name, examples: teach.examples }])) return;
    setTeach(null);
    setTeachMsg('');
    announce('Saved ' + name + ' on this device.');
  };

  const beginExample = () => {
    if (!running || capture.current || !teach || teach.examples.length >= 3) return;
    capture.current = { from: performance.now() };
    setCapturing(true);
    setTeachMsg('Play the sound now. Listening for four seconds…');
  };
  const whatIsPlaying = () => {
    const message = active?.message ?? (running ? noSignal ? 'No microphone signal.' :
      heard ? 'Possible sound. ' + heard + '.' : 'Listening. No clear sound identified.' : stage || 'Say start listening first.');
    announce(message);
  };
  const hours = startedAt ? (Date.now() - startedAt) / 3600000 : 0;
  const active = caption.event && (SOUND_TYPES.some(t => t.id === caption.event!.key) || caption.event.key.startsWith('custom') || caption.event.key.startsWith('name')) ? caption.event : null;
  useVoiceActions('Sound alerts', [
    { say: ['start listening', 'start', 'listen'], run: start },
    { say: ['stop listening', 'pause'], run: stop },
    { say: ['what do you hear', 'what can you hear'], run: whatIsPlaying },
    { say: ['road mode', 'road'], run: () => setMode('road') },
    { say: ['home mode', 'indoors'], run: () => setMode('home') },
    { say: ['all sounds'], run: () => setMode('all') },
    { say: ['name alert on'], run: () => toggleName(true) },
    { say: ['name alert off'], run: () => toggleName(false) },
    { say: ['record example'], run: beginExample },
    { say: ['save sound'], run: saveSound }
  ]);

  return (
    <Screen title="Sound alerts" tone="hearing" icon="bell">
      <Card className={'sound-panel ' + (active ? (active.priority === Priority.DANGER ? 'flash-danger' : 'flash-warn') : '')}>
        <div className="sound-visual" aria-hidden>
          <Icon name={active ? 'alert' : running || nameOn ? 'wave' : 'ear'} size={44} />
        </div>
        <Big>{active ? active.message : stage || (running ? 'Listening' : nameOn ? 'Name alerts on' : 'Ready to listen')}</Big>
        {running && <div className="meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={level} aria-label="Microphone level"><span style={{ width: level + '%' }} /></div>}
        {!active && running && <p className="muted small center">{noSignal ? 'No mic signal. Check mute or try a sound.' : heard ? 'Possible sound · ' + heard : 'No clear sound identified'}</p>}
        {!active && !running && !stage && !nameOn && <p className="muted small center">Watch for horns, sirens, alarms, doorbells and knocks.</p>}
      </Card>
      {error && <div role="alert"><Note kind="warn">{error}</Note></div>}
      {(running || stage)
        ? <Button kind="danger" big icon="stop" onClick={stop}>{stage ? 'Cancel' : 'Stop listening'}</Button>
        : <Button kind="primary" big icon="ear" onClick={start}>Start listening</Button>}
      {nameOn && !running && !stage && <Button icon="stop" onClick={stopName}>Stop name alerts</Button>}

      <Segmented label="Sounds to monitor" value={mode} onChange={setMode} options={[{ value: 'all', label: 'All' }, { value: 'road', label: 'Road' }, { value: 'home', label: 'Home' }]} />
      <More title="Alert preferences">
        <p className="muted small">{mode === 'road' ? 'Road covers horns, sirens, alarms and shouting. Wind and traffic can hide sounds.' : mode === 'home' ? 'Home covers alarms, shouting, doorbells, knocking, a crying baby and running water.' : 'All includes sounds from both Home and Road.'}</p>
        <Slider label="Sensitivity" value={p.sensitivity} min={0} max={1} step={0.05} format={v => (v < 0.35 ? 'Fewer alerts' : v > 0.65 ? 'More alerts' : 'Balanced')} onChange={v => updateProfile({ sensitivity: v })} />
        <p className="muted small">{canVibrate() && p.vibration ? 'A siren pulses long, short, long. A horn pulses short, long. An alarm pulses three times.' : 'Vibration is off or unavailable. Watch for the alert on screen.'}</p>
      </More>
      <More title={nameOn ? 'Name alerts · On' : 'Name alerts'}>
        <Field label="Name or phrase" value={p.wakeName} onChange={v => { if (nameOn) stopName(); updateProfile({ wakeName: v }); }} />
        <Toggle label="Alert when I’m called" hint={canListen() ? 'Uses offline speech recognition. Editing your name pauses this alert.' : 'Offline speech recognition is unavailable here.'} checked={nameOn} onChange={toggleName} />
      </More>

      <More title="Teach a new sound">
        {!teach ? (
          <>
            <p className="muted small">Play your own doorbell, whistle or beep three times. Only the sound categories and their scores are saved here.</p>
            {running ? <Button icon="plus" onClick={() => setTeach({ name: '', examples: [] })}>Teach a sound</Button>
              : <Button kind="primary" icon="ear" onClick={start} disabled={!!stage}>{stage || 'Start listening to teach a sound'}</Button>}
          </>
        ) : (
          <div className="stack">
            <Field label="Name of the sound" value={teach.name} onChange={v => setTeach({ ...teach, name: v })} placeholder="Pressure cooker" />
            <div className="button-row">
              {teach.examples.length < 3 && (running
                ? <Button kind="primary" icon="mic" onClick={beginExample} disabled={capturing}>{capturing ? 'Listening…' : 'Record example ' + (teach.examples.length + 1)}</Button>
                : <Button kind="primary" icon="ear" onClick={start} disabled={!!stage}>{stage || 'Resume listening'}</Button>)}
              {teach.examples.length === 3 && <Button kind="primary" onClick={saveSound} disabled={!teach.name.trim()}>Save sound</Button>}
              <Button kind="ghost" onClick={() => { cancelExample(); setTeach(null); }}>Cancel</Button>
            </div>
            {teachMsg && <p className="muted" role="status">{teachMsg}</p>}
          </div>
        )}
        {sounds.length > 0 && (
          <ul className="list">
            {sounds.map(s => (
              <li key={s.id} className="list-row"><span>{s.name}</span>
                <button className="icon-btn" aria-label={'Delete ' + s.name} onClick={() => storeSounds(sounds.filter(x => x.id !== s.id))}><Icon name="trash" size={20} /></button>
              </li>
            ))}
          </ul>
        )}
      </More>

      {history.length > 0 && (
        <More title={'Recent alerts · ' + history.length}>
          <ul className="list">
            {history.map((h, i) => (
              <li key={i} className="list-row"><span><span className={'dot dot-' + (h.priority === Priority.DANGER ? 'danger' : h.priority === Priority.WARNING ? 'warn' : 'info')} />{h.msg}</span>
                <span className="muted small">{new Date(h.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span></li>
            ))}
          </ul>
          <div className="row-between">
            <Button kind="ghost" onClick={() => setFalseAlarms(n => n + 1)}>That was a false alarm</Button>
            <span className="muted small">{falseAlarms} false {hours > 0.01 ? '· ' + (falseAlarms / hours).toFixed(1) + ' per hour' : ''}</span>
          </div>
        </More>
      )}
    </Screen>
  );
}
