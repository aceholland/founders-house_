import { useEffect, useRef, useState } from 'react';
import { announce, onStopAll } from '../../core/feedback';
import { useCamera, useFrameLoop } from '../../core/camera';
import { vibrate } from '../../core/haptics';
import { handLandmarker, poseLandmarker, videoTs } from '../../core/models';
import { useProfile } from '../../core/profile';
import { canListen, listen, Listener, speak } from '../../core/speech';
import { tone } from '../../core/spatial';
import { Icon } from '../../ui/Icon';
import { Big, Button, Card, Field, More, Note, Pill, Screen, Segmented } from '../../ui/kit';
import { loadTaught, referenceSigns, saveTaught, signsInText, signVideos, SignVideo } from './library';
import { AvatarItem, phrasesInText, SignAvatar } from './SignAvatar';
import { useVoiceActions } from '../../core/voice';
import {
  Clip, compatibleExample, labelKey, LearnedSign, makeClip, matchVocabulary, normalizeFrame, ObservedPoint, P, ReferenceSign, TimedFrame, topCandidates
} from './signs';

/*
 * Two-way communication (sections 3.1 and 9.3 H1). Hearing to deaf: live captions (with sign
 * clips for known words). Deaf to hearing: a clinic phrase board and isolated-sign recognition
 * that speaks the recognised phrase aloud. Only landmarks are processed; no video is stored.
 */

const PHRASES: { group: string; items: string[] }[] = [
  { group: 'Basics', items: ['Hello', 'Thank you', 'Yes', 'No', 'Please wait', 'Please write it down', 'Please speak slowly', 'I am deaf. I use sign language', 'Can you repeat that?', 'I understand'] },
  { group: 'Clinic', items: ['I have an appointment', 'I need a doctor', 'I need an interpreter', 'Where is the registration desk?', 'Where is the toilet?', 'How long is the wait?', 'I am allergic to some medicines', 'I take medicine every day', 'Please show me on paper', 'What is the next step?'] },
  { group: 'Symptoms', items: ['I am in pain', 'It hurts here', 'I have a fever', 'I feel dizzy', 'I have a headache', 'My stomach hurts', 'I cannot breathe well', 'I have been sick for three days', 'I feel weak', 'I am cold'] },
  { group: 'Urgent', items: ['Help me, please', 'Call my family', 'This is an emergency', 'Call an ambulance', 'I am lost'] }
];

export function TalkScreen() {
  const [tab, setTab] = useState<'captions' | 'phrases' | 'sign' | 'tosign'>('captions');
  useVoiceActions('Talk', [
    { say: ['captions', 'show captions'], run: () => setTab('captions') },
    { say: ['phrases', 'phrase board'], run: () => setTab('phrases') },
    { say: ['sign language', 'recognise sign', 'sign'], run: () => setTab('sign') },
    { say: ['text to sign', 'show in sign', 'sign this'], run: () => setTab('tosign') }
  ]);
  return (
    <Screen title="Talk" subtitle="Between a deaf signer and a hearing person" tone="hearing" icon="chat">
      <Segmented label="Mode" value={tab} onChange={setTab} options={[{ value: 'captions', label: 'Captions' }, { value: 'phrases', label: 'Phrases' }, { value: 'sign', label: 'Sign→Voice' }, { value: 'tosign', label: 'Text→Sign' }]} />
      {tab === 'captions' && <Captions />}
      {tab === 'tosign' && <TextToSign />}
      {tab === 'phrases' && <Phrases />}
      {tab === 'sign' && <SignRecognizer />}
    </Screen>
  );
}

/* ---------------- Captions ---------------- */

function Captions() {
  const p = useProfile();
  const [lang, setLang] = useState(p.language);
  const [lines, setLines] = useState<string[]>([]);
  const [interim, setInterim] = useState('');
  const [on, setOn] = useState(false);
  const [listeningStatus, setListeningStatus] = useState('');
  const session = useRef(0);
  const [error, setError] = useState('');
  const [reply, setReply] = useState('');
  const [lib, setLib] = useState<SignVideo[]>([]);
  const [clip, setClip] = useState<SignVideo | null>(null);
  const [refs, setRefs] = useState<ReferenceSign[]>([]);
  const [avatarOn, setAvatarOn] = useState(true);
  const [avatarItems, setAvatarItems] = useState<AvatarItem[]>([]);
  const rec = useRef<Listener | null>(null);

  useEffect(() => { signVideos().then(setLib).catch(() => undefined); referenceSigns().then(setRefs).catch(() => undefined); }, []);
  const stopCaptions = () => {
    session.current++;
    rec.current?.stop();
    rec.current = null;
    setListeningStatus('');
    setInterim('');
    setOn(false);
  };
  useEffect(() => {
    const remove = onStopAll(stopCaptions);
    return () => { remove(); stopCaptions(); };
  }, []);

  const toggle = () => {
    if (on) { stopCaptions(); return; }
    const current = ++session.current;
    setListeningStatus('Starting captions…');
    setError('');
    setOn(true);
    rec.current = listen({
      continuous: true, lang,
      onStatus: (status) => { if (session.current === current) setListeningStatus(status); },
      onEnd: () => { if (session.current === current) { setOn(false); setInterim(''); setListeningStatus(''); } },
      onText: (t, final) => {
        if (session.current !== current) return;
        if (final) { setLines((l) => [...l, t].slice(-30)); setInterim(''); }
        else setInterim(t);
      },
      onError: (m) => {
        if (session.current !== current) return;
        setError(m); setOn(false); setInterim(''); setListeningStatus('');
      }
    });
  };

  useVoiceActions('', [
    { say: ['start captions', 'captions on'], run: () => { if (!on) toggle(); } },
    { say: ['stop captions', 'captions off'], run: () => { if (on) toggle(); } },
    { say: ['say', 'speak', 'बोलो'], run: (rest) => { if (rest) speak(rest, { force: true, interrupt: true, lang }); } }
  ]);

  const latest = interim || lines[lines.length - 1] || '';
  const signs = signsInText(latest, lib);
  const finalLine = lines[lines.length - 1] ?? '';
  useEffect(() => {
    const labels = phrasesInText(finalLine, refs.map((r) => r.label));
    setAvatarItems(labels.map((l) => ({ label: l, clip: refs.find((r) => r.label === l)!.examples[0] })));
  }, [finalLine, refs]);

  return (
    <>
      <Card className="caption-card">
        <div className="captions" aria-live="polite">
          {lines.slice(-4).map((l, i) => <p key={i} className="cap-old">{l}</p>)}
          <p className="cap-now">{interim || (lines.length ? '' : on ? 'Ask the other person to speak.' : 'Captions are off.')}</p>
        </div>
        {signs.length > 0 && (
          <div className="chips">
            {signs.map((s) => <button key={s.label} className="chip" onClick={() => setClip(s)}><Icon name="play" size={14} /> ISL: {s.label}</button>)}
          </div>
        )}
        {clip && <video className="sign-clip" src={clip.url} autoPlay muted playsInline onEnded={() => setClip(null)} aria-label={`Sign for ${clip.label}`} />}
        {avatarOn && avatarItems.length > 0 && <SignAvatar items={avatarItems} height={220} />}
      </Card>
      {on && listeningStatus && <p role="status" className="muted small center">{listeningStatus}</p>}
      {error && <div role="alert"><Note kind="warn">{error}</Note></div>}
      {!canListen(lang) && <Note kind="warn">Offline captions for this language are unavailable here. Try English or type a reply.</Note>}
      <div className="button-row">
        <Button kind={on ? 'danger' : 'primary'} big icon={on ? 'stop' : 'mic'} onClick={toggle} disabled={!on && !canListen(lang)}>{on ? 'Stop captions' : 'Start captions'}</Button>
        <Segmented label="Spoken language" value={lang} onChange={(next) => {
          if (lang === next) return;
          stopCaptions(); setLang(next); setError('');
        }} options={[{ value: 'en-IN', label: 'English' }, { value: 'hi-IN', label: 'हिन्दी' }]} />
      </div>
      <Card>
        <h2 className="card-title">Reply</h2>
        <form className="ask-row" onSubmit={(e) => { e.preventDefault(); if (reply.trim()) { speak(reply, { force: true, interrupt: true, lang }); setLines((l) => [...l, `You: ${reply}`]); setReply(''); } }}>
          <input value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Type, and Guide speaks it aloud" aria-label="Reply" />
          <button type="submit" className="mic" aria-label="Speak reply"><Icon name="sound" size={22} /></button>
        </form>
        <label className="row toggle">
          <span className="row-text"><span className="row-label">Sign known words with the 3D avatar</span><span className="row-hint">ISL signs from real signers, for words in the vocabulary</span></span>
          <input type="checkbox" role="switch" checked={avatarOn} onChange={(e) => setAvatarOn(e.target.checked)} />
          <span className="switch" aria-hidden />
        </label>
        {lines.length > 0 && <Button kind="ghost" onClick={() => { setInterim(''); setLines([]); setClip(null); }}>Clear conversation</Button>}
      </Card>
    </>
  );
}

/* ---------------- Text or speech -> sign (two-way, after DeepVisionTech Let'sTalkSign) ---------------- */

function TextToSign() {
  const [refs, setRefs] = useState<ReferenceSign[]>([]);
  const [lib, setLib] = useState<SignVideo[]>([]);
  const [text, setText] = useState('');
  const [items, setItems] = useState<AvatarItem[]>([]);
  const [missing, setMissing] = useState<string[]>([]);
  const [style, setStyle] = useState<'avatar' | 'video'>('avatar');
  const [videoIndex, setVideoIndex] = useState(0);
  const [hearing, setHearing] = useState(false);
  const taught = useRef(loadTaught());
  const [notice, setNotice] = useState('');
  const reader = useRef<Listener | null>(null);
  useEffect(() => {
    const stop = () => { reader.current?.stop(); setHearing(false); };
    const remove = onStopAll(stop);
    return () => { remove(); reader.current?.stop(); };
  }, []);

  useEffect(() => { referenceSigns().then(setRefs).catch(() => setNotice('Sign references unavailable. Check the offline files in Settings.')); signVideos().then(setLib).catch(() => setNotice('Signer videos unavailable. Check the offline files in Settings.')); }, []);

  const vocabulary = [...taught.current.map((t) => t.label), ...refs.map((r) => r.label)];
  const show = (t: string) => {
    const labels = phrasesInText(t, vocabulary);
    const its = labels.map((l) => ({ label: l, clip: (taught.current.find((x) => x.label === l)?.examples[0] ?? refs.find((r) => r.label === l)!.examples[0]) }));
    setItems(its);
    setVideoIndex(0);
    const covered = new Set(labels.join(' ').toLowerCase().split(' '));
    setMissing(t.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter((w) => w && !covered.has(w)));
    const message = its.length ? '' : 'No matching signs. Choose a word from Vocabulary below.';
    setNotice(message);
    if (message) announce(message);
  };
  useVoiceActions('', [{ say: ['sign', 'show', 'translate'], run: (rest) => { if (rest) { setText(rest); show(rest); } } }]);

  const mic = () => {
    if (hearing) { reader.current?.stop(); setHearing(false); return; }
    setHearing(true);
    reader.current = listen({ onText: (t, final) => { setText(t); if (final) { reader.current?.stop(); show(t); setHearing(false); } }, onEnd: () => setHearing(false), onError: (m) => { setNotice(m); setHearing(false); } });
  };
  const videos = items.map((i) => lib.find((v) => v.label.toLowerCase() === i.label.toLowerCase())).filter(Boolean) as SignVideo[];

  return (
    <>
      <Card>
        <form className="ask-row" onSubmit={(e) => { e.preventDefault(); show(text); }}>
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Type or say: hello doctor thank you" aria-label="Text to sign" />
          {canListen() && <button type="button" className={`mic ${hearing ? 'on' : ''}`} onClick={mic} aria-label="Speak"><Icon name="mic" size={24} /></button>}
        </form>
        <Button kind="primary" onClick={() => show(text)} disabled={!text.trim()}>Show signs</Button>
        {notice && <p role="status">{notice}</p>}
        {style === 'video' && items.length > 0 && !videos.length && <p role="status">This phrase has no video. Use the avatar to see your saved example.</p>}
        <Segmented label="Show as" value={style} onChange={setStyle} options={[{ value: 'avatar', label: '3D avatar' }, { value: 'video', label: 'Signer video' }]} />
        {items.length > 0 && style === 'avatar' && <SignAvatar items={items} height={320} />}
        {items.length > 0 && style === 'video' && videos[videoIndex] && (
          <video key={videos[videoIndex].url} className="sign-clip" src={videos[videoIndex].url} autoPlay muted playsInline onEnded={() => setVideoIndex((i) => (i + 1) % videos.length)} aria-label={`Sign: ${videos[videoIndex].label}`} />
        )}
        {missing.length > 0 && items.length > 0 && <p className="muted small">Not in the vocabulary yet: {missing.join(', ')}</p>}
      </Card>
      <More title={`Vocabulary (${vocabulary.length} signs)`}>
        <div className="chips">{vocabulary.map((v) => <button key={v} className="chip" onClick={() => { const t = `${text} ${v}`.trim(); setText(t); show(t); }}>{v}</button>)}</div>
      </More>
      <Note>Every movement is replayed from a real ISL signer's recording (INCLUDE dataset) or a phrase you taught. One sign language and a small vocabulary; a deaf signer should validate each sign before use.</Note>
    </>
  );
}

/* ---------------- Phrase board ---------------- */

function Phrases() {
  const [shown, setShown] = useState<string | null>(null);
  const [custom, setCustom] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem('guide.phrases.v1') ?? '[]'); } catch { return []; } });
  const [draft, setDraft] = useState('');
  const say = (t: string) => { setShown(t); speak(t, { force: true, interrupt: true }); vibrate([40]); };

  if (shown) {
    return (
      <button className="show-card" onClick={() => setShown(null)} aria-label={`${shown}. Tap to close.`}>
        <span className="show-text">{shown}</span>
        <span className="muted">Tap to close · Shown to the other person and spoken aloud</span>
      </button>
    );
  }
  return (
    <>
      {custom.length > 0 && (
        <Card><h2 className="card-title">My phrases</h2>
          <div className="phrase-grid">{custom.map((t) => <button key={t} className="phrase" onClick={() => say(t)}>{t}</button>)}</div>
        </Card>
      )}
      {PHRASES.map((g) => (
        <More key={g.group} title={g.group} open={g.group === 'Basics'}>
          <div className="phrase-grid">{g.items.map((t) => <button key={t} className="phrase" onClick={() => say(t)}>{t}</button>)}</div>
        </More>
      ))}
      <Card>
        <form className="ask-row" onSubmit={(e) => { e.preventDefault(); if (draft.trim()) { const n = [draft.trim(), ...custom].slice(0, 30); setCustom(n); localStorage.setItem('guide.phrases.v1', JSON.stringify(n)); setDraft(''); } }}>
          <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Add your own phrase" aria-label="New phrase" />
          <button type="submit" className="mic" aria-label="Add phrase"><Icon name="plus" size={22} /></button>
        </form>
      </Card>
    </>
  );
}

/* ---------------- Sign recognition ---------------- */

const CAPTURE_MS = 2600;

function SignRecognizer() {
  const cam = useCamera('user');
  const [refs, setRefs] = useState<ReferenceSign[]>([]);
  const [taught, setTaught] = useState<LearnedSign[]>(loadTaught);
  const [phase, setPhase] = useState<'idle' | 'count' | 'capture' | 'thinking'>('idle');
  const [count, setCount] = useState(3);
  const [result, setResult] = useState<{ text: string; ok: boolean; detail?: string } | null>(null);
  const [candidates, setCandidates] = useState<{ label: string; d: number }[]>([]);
  const [teachLabel, setTeachLabel] = useState('');
  const [teachClips, setTeachClips] = useState<Clip[]>([]);
  const [msg, setMsg] = useState('');
  const [tracking, setTracking] = useState({ hands: 0, body: false });
  const overlay = useRef<HTMLCanvasElement>(null);
  const capturing = useRef<TimedFrame[] | null>(null);
  const cancelRecording = useRef<(() => void) | null>(null);

  useEffect(() => { referenceSigns().then(setRefs).catch((e) => setMsg(`Reference signs could not load: ${e.message}`)); }, []);

  const startCamera = () => {
    setResult(null);
    setTracking({ hands: 0, body: false });
    void cam.start('user', async () => {
      // Each MediaPipe task initializes a WASM runtime. Avoid overlapping loaders.
      await handLandmarker();
      await poseLandmarker();
    });
  };

  useFrameLoop(cam, 15, async (v, now) => {
      const [hl, pl] = await Promise.all([handLandmarker(), poseLandmarker()]);
      const ts = videoTs();
      const hands = hl.detectForVideo(v, ts);
      const pose = pl.detectForVideo(v, ts + 0.5);
      const aspect = v.videoHeight / v.videoWidth;
      const pts: ObservedPoint[] = (pose.landmarks?.[0] ?? []).map((l: any) => ({ p: { x: l.x, y: l.y * aspect, z: l.z }, visibility: Math.min(l.visibility ?? 1, l.presence ?? 1) }));
      const hs: P[][] = (hands.landmarks ?? []).map((h) => h.map((l) => ({ x: l.x, y: l.y * aspect, z: l.z })));
      setTracking({ hands: hs.length, body: pts.length >= 25 && pts[11].visibility > 0.55 && pts[12].visibility > 0.55 });
      if (capturing.current) capturing.current.push({ t: now, frame: normalizeFrame(pts, hs) });
      drawSkeleton(overlay.current, v, pose.landmarks?.[0] ?? [], hands.landmarks ?? []);
  });

  useEffect(() => {
    if (!cam.running) { setPhase('idle'); return; }
    return () => {
      cancelRecording.current?.();
      const c = overlay.current;
      if (c) c.getContext('2d')?.clearRect(0, 0, c.width, c.height);
    };
  }, [cam.running]);

  const record = (): Promise<Clip | null | undefined> => new Promise((resolve) => {
    cancelRecording.current?.();
    let timer: ReturnType<typeof setTimeout>;
    cancelRecording.current = () => {
      clearInterval(iv);
      clearTimeout(timer);
      capturing.current = null;
      resolve(undefined);
    };
    setPhase('count'); setResult(null); setCandidates([]);
    let n = 3;
    setCount(n);
    tone(0, { freq: 660, ms: 80 });
    const iv = setInterval(() => {
      n--;
      if (n > 0) { setCount(n); tone(0, { freq: 660, ms: 80 }); vibrate([30]); return; }
      clearInterval(iv);
      tone(0, { freq: 990, ms: 140 }); vibrate([80]);
      setPhase('capture');
      capturing.current = [];
      timer = setTimeout(() => {
        const frames = capturing.current ?? [];
        capturing.current = null;
        setPhase('thinking');
        timer = setTimeout(() => {
          cancelRecording.current = null;
          resolve(makeClip(frames));
        }, 20);
      }, CAPTURE_MS);
    }, 800);
  });

  const recognise = async () => {
    const clip = await record();
    if (clip === undefined || !cam.videoRef.current?.srcObject) return;
    setPhase('idle');
    if (!clip) { setResult({ text: 'I could not see your hands and shoulders clearly.', ok: false, detail: 'Sit back so your upper body fits in the picture, with good light, and sign once.' }); return; }
    const m = matchVocabulary(clip, taught, refs);
    setCandidates(topCandidates(clip, taught, refs));
    if (m) {
      setResult({ text: m.label, ok: true, detail: `${m.source === 'personal' ? 'Your taught phrase' : 'INCLUDE reference sign'} · confidence ${Math.round(m.confidence * 100)}%` });
      speak(m.label, { force: true, interrupt: true });
    } else {
      setResult({ text: 'Not sure, please repeat.', ok: false, detail: 'Or tap the right meaning below to say it.' });
    }
  };

  const recordExample = async () => {
    if (!teachLabel.trim()) { setMsg('Type the phrase first.'); return; }
    const clip = await record();
    if (clip === undefined || !cam.videoRef.current?.srcObject) return;
    setPhase('idle');
    if (!clip) { setMsg('That recording was incomplete. Keep hands and shoulders in view and try again.'); return; }
    if (!compatibleExample(teachClips, clip)) { setMsg('That example looked different from the earlier ones. Sign it the same way again.'); return; }
    const next = [...teachClips, clip];
    setTeachClips(next);
    setMsg(next.length < 2 ? 'Example 1 saved. Record it once more.' : next.length < 3 ? 'Two examples saved. Save now, or add a third for better matching.' : 'Three examples saved.');
  };

  const saveTaughtSign = () => {
    const key = labelKey(teachLabel);
    const next = [...taught.filter((s) => labelKey(s.label) !== key), { id: Math.random().toString(36).slice(2, 9), label: teachLabel.trim(), examples: teachClips }];
    if (next.length > 50) { setMsg('You have 50 phrases. Delete one before adding another.'); return; }
    try { saveTaught(next); } catch { setMsg('The phrase could not be saved. Check available storage.'); return; }
    setTaught(next);
    announce(`Saved the sign for ${teachLabel.trim()}.`);
    setTeachLabel(''); setTeachClips([]); setMsg('Phrase saved.');
  };

  return (
    <>
      <Card className="camera-card">
        <div className="camera">
          <video ref={cam.videoRef} playsInline muted aria-hidden className="mirror" />
          <canvas ref={overlay} className="mirror" aria-hidden />
          {!cam.running && <div className="camera-idle"><p role="status">{cam.pending || 'Keep your shoulders and hands in view.'}</p></div>}
          {phase === 'count' && <div className="countdown">{count}</div>}
          {phase === 'capture' && <div className="countdown rec">Sign now</div>}
          {cam.running && <div className="camera-status"><Pill kind={tracking.body ? 'ok' : 'warn'}>{tracking.body ? 'Shoulders seen' : 'Move back'}</Pill><Pill kind={tracking.hands ? 'ok' : 'warn'}>{tracking.hands} hand{tracking.hands === 1 ? '' : 's'}</Pill></div>}
        </div>
      </Card>
      {(cam.error || msg) && <div role="status"><Note kind={cam.error ? 'warn' : 'info'}>{cam.error || msg}</Note></div>}
      <div className="button-row">
        {!cam.running && !cam.pending && <Button kind="primary" big icon="camera" onClick={startCamera}>Open camera</Button>}
        {cam.running && <Button kind="primary" big icon="hand" onClick={recognise} disabled={phase !== 'idle' || !(refs.length || taught.length)}>{phase === 'idle' ? 'Recognise a sign' : 'Watching…'}</Button>}
        {(cam.running || cam.pending) && <Button kind="danger" big icon="stop" onClick={cam.stop}>{cam.running ? 'Stop camera' : 'Cancel'}</Button>}
      </div>

      {result && (
        <Card>
          <Big className={result.ok ? '' : 'warn'}>{result.text}</Big>
          {result.detail && <p className="muted small center">{result.detail}</p>}
          {candidates.length > 0 && (
            <div className="chips">
              {candidates.map((c) => <button key={c.label} className="chip" onClick={() => { speak(c.label, { force: true, interrupt: true }); setResult({ text: c.label, ok: true, detail: 'Chosen by you' }); }}>{c.label}</button>)}
            </div>
          )}
        </Card>
      )}

      <More title="Teach a new phrase">
        <p className="muted small">Record the same sign two or three times. Your phrases are matched first and stay on this phone.</p>
        <Field label="Phrase" value={teachLabel} onChange={(v) => { setTeachLabel(v); setTeachClips([]); }} placeholder="I need my medicine" />
        <div className="button-row">
          <Button icon="hand" onClick={recordExample} disabled={!cam.running || phase !== 'idle' || teachClips.length >= 3}>Record example {Math.min(3, teachClips.length + 1)}</Button>
          <Button kind="primary" onClick={saveTaughtSign} disabled={teachClips.length < 2 || phase !== 'idle' || !teachLabel.trim()}>Save phrase</Button>
        </div>
        {taught.length > 0 && (
          <ul className="list">
            {taught.map((s) => (
              <li key={s.id} className="list-row"><span>{s.label} <span className="muted small">({s.examples.length} examples)</span></span>
                <button className="icon-btn" aria-label={`Delete ${s.label}`} onClick={() => { const n = taught.filter((x) => x.id !== s.id); setTaught(n); saveTaught(n); }}><Icon name="trash" size={20} /></button></li>
            ))}
          </ul>
        )}
      </More>

      <Note>Recognises isolated signs. Includes {refs.length ? `${refs.length} reference signs from the INCLUDE dataset` : 'loading reference signs'} plus your own phrases. Accuracy has not been measured with independent signers yet. For important conversations, use a human ISL interpreter.</Note>
    </>
  );
}

const HAND_LINKS = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17]];
const POSE_LINKS = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24]];

function drawSkeleton(c: HTMLCanvasElement | null, v: HTMLVideoElement, pose: { x: number; y: number }[], hands: { x: number; y: number }[][]) {
  if (!c) return;
  if (c.width !== v.videoWidth) { c.width = v.videoWidth; c.height = v.videoHeight; }
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.lineWidth = Math.max(2, c.width / 200);
  ctx.strokeStyle = 'rgba(120,170,255,0.9)';
  for (const [a, b] of POSE_LINKS) if (pose[a] && pose[b]) { ctx.beginPath(); ctx.moveTo(pose[a].x * c.width, pose[a].y * c.height); ctx.lineTo(pose[b].x * c.width, pose[b].y * c.height); ctx.stroke(); }
  ctx.strokeStyle = 'rgba(255,214,90,0.95)';
  for (const h of hands) for (const [a, b] of HAND_LINKS) { ctx.beginPath(); ctx.moveTo(h[a].x * c.width, h[a].y * c.height); ctx.lineTo(h[b].x * c.width, h[b].y * c.height); ctx.stroke(); }
}
