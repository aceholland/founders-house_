import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { announce, feedback, onStopAll, Priority } from '../../core/feedback';
import { observe } from '../../core/context5';
import { useCamera, useFrameLoop } from '../../core/camera';
import { ownResource, ResourceOwner } from '../../core/resources';
import { vibrate } from '../../core/haptics';
import { handLandmarker, poseLandmarker, videoTs } from '../../core/models';
import { useRoute } from '../../core/nav';
import { WordPlayer } from '../media/WordPlayer';
import { clearSuggestion, suggestedWord } from './teaching';
import { useCaptionSigns, useVocabulary } from './vocabulary';
import { storyUnits } from './words';
import { useProfile } from '../../core/profile';
import { useKeywordAlerts } from '../../core/keywords';
import { KeywordField } from '../../ui/KeywordField';
import { canListen, listen, Listener, speak, stopSpeaking } from '../../core/speech';
import { CaptionGate, consumeCaptionRequest } from './conversation';
import { openBraille } from '../braille/tactile';
import { openNotebook } from '../notebook/handoff';
import { restricted } from '../notebook/threads';
import { tone } from '../../core/spatial';
import { Icon } from '../../ui/Icon';
import { Big, Button, Card, Field, More, Note, Pill, Screen, Segmented, Toggle } from '../../ui/kit';
import { loadTaught, referenceSigns, saveTaught, signsInText, signVideos, SignVideo } from './library';
import { SignAvatar } from './SignAvatar';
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
  const [lines,setLines]=useState<string[]>([]);
  const [reply,setReply]=useState('');
  const profile=useProfile();
  const [lang,setLang]=useState(profile.language);
  const clear=()=>{
    setLines([]);setReply('');
    if(!feedback.current)stopSpeaking();
  };
  const draftReply=(text:string)=>{
    setReply(current=>[current.trim(),text.trim()].filter(Boolean).join(' ').slice(0,600));
    setTab('captions');
  };
  useEffect(()=>onStopAll(clear),[]);
  useEffect(()=>()=>observe('hearing',''),[]);
  useEffect(()=>{
    if(tab!=='captions')observe('hearing',tab==='phrases'?'Phrase board open':tab==='sign'?'Sign to voice mode':'Text to sign mode');
  },[tab]);
  const {params} = useRoute();
  useEffect(()=>{
    const mode=params.get('mode');
    if(mode==='teach'||mode==='sign')setTab('sign');
    if(mode==='tosign'||mode==='phrases'||mode==='captions')setTab(mode);
  },[params]);
  useVoiceActions('Talk', [
    { say: ['captions', 'show captions'], run: () => setTab('captions') },
    { say: ['phrases', 'phrase board'], run: () => setTab('phrases') },
    { say: ['sign language', 'recognise sign', 'sign'], run: () => setTab('sign') },
    { say: ['text to sign', 'show in sign', 'sign this'], run: () => setTab('tosign') }
  ]);
  return (
    <Screen title="Talk" subtitle="Between a deaf signer and a hearing person" tone="hearing" icon="chat">
      <Segmented label="Mode" value={tab} onChange={setTab} options={[{ value: 'captions', label: 'Captions' }, { value: 'phrases', label: 'Phrases' }, { value: 'sign', label: 'Sign→Voice' }, { value: 'tosign', label: 'Text→Sign' }]} />
      {tab === 'captions' && <Captions {...{lines,setLines,reply,setReply,lang,setLang,clear}}/>}
      {tab === 'tosign' && <TextToSign />}
      {tab === 'phrases' && <Phrases draftReply={draftReply}/>}
      {tab === 'sign' && <SignRecognizer draftReply={draftReply}/>}
      {tab!=='captions' && (!!lines.length||!!reply) && <Card>
        <p>{lines.length} conversation lines{reply?' and a reply draft':''} kept until you leave Talk.</p>
        <Button onClick={()=>setTab('captions')}>Return to conversation</Button>
        <Button onClick={clear}>Clear conversation</Button>
      </Card>}
    </Screen>
  );
}

/* ---------------- Captions ---------------- */

interface Conversation {
  lines:string[];
  setLines:Dispatch<SetStateAction<string[]>>;
  reply:string;
  setReply:(text:string)=>void;
  lang:ReturnType<typeof useProfile>['language'];
  setLang:(lang:ReturnType<typeof useProfile>['language'])=>void;
  clear:()=>void;
}

function Captions({lines,setLines,reply,setReply,lang,setLang,clear}:Conversation) {
  const p = useProfile();
  const gate=useRef(new CaptionGate());
  const [interim, setInterim] = useState('');
  const [on, setOn] = useState(false);
  const [error, setError] = useState('');
  const [lib, setLib] = useState<SignVideo[]>([]);
  const [clip, setClip] = useState<SignVideo | null>(null);
  const {entries} = useVocabulary();
  const [study,setStudy]=useState('');
  const [avatarOn, setAvatarOn] = useState(true);
  const words = useKeywordAlerts('talk-name');
  const rec = useRef<Listener | null>(null);

  useEffect(() => { signVideos().then(setLib).catch(() => undefined); }, []);
  useEffect(() => onStopAll(() => {
    rec.current?.stop(); setOn(false); setClip(null); setInterim(''); setStudy(''); gate.current.reset();
  }), []);
  useEffect(() => () => rec.current?.stop(), []);
  useEffect(()=>{
    observe('hearing',on?'Conversation captions active':lines.length?'Conversation available for review':'');
  },[on,!!lines.length]);

  const toggle = () => {
    if (on) { rec.current?.stop(); setOn(false); return; }
    setError('');
    gate.current.reset();
    setOn(true);
    rec.current = listen({
      continuous: true, lang,
      onText: (t, final) => {
        if (!final) { setInterim(t); return; }
        setInterim('');
        if(!gate.current.accept(t,performance.now()))return;
        words.check(t);
        setLines(l => [...l, t].slice(-30));
      },
      onError: (m) => { setError(m); setOn(false); },
      onEnd: () => { words.clear(); setOn(false); setInterim(''); }
    });
  };
  // Only a one-use, local request from Sound may carry microphone consent.
  useEffect(()=>{
    const timer=setTimeout(()=>{if(consumeCaptionRequest()&&!document.hidden)toggle();},0);
    return ()=>clearTimeout(timer);
  },[]);

  const send=(text:string)=>{
    if(!text.trim())return;
    if((feedback.current?.priority??Priority.INFO)>=Priority.WARNING){
      setError('An alert is active. Check it first, then try your reply again.');
      return;
    }
    setError('');
    void speak(text.trim(),{force:true,interrupt:true,lang});
    setLines(l=>[...l,'You: '+text.trim()].slice(-30));
    setReply('');
  };
  const erase=()=>{
    clear(); setInterim('');setClip(null);setStudy('');setError('');gate.current.reset();
  };

  useVoiceActions('', [
    { say: ['start captions', 'captions on'], run: () => { if (!on) toggle(); } },
    { say: ['stop captions', 'captions off'], run: () => { if (on) toggle(); } },
    { say: ['say', 'speak', 'बोलो'], run: (rest) => send(rest) },
    { say: ['speak reply'],run:()=>send(reply) },
    { say: ['clear conversation'],run:erase }
  ]);

  const latest = interim || lines[lines.length - 1] || '';
  const signs = signsInText(latest, lib);
  const finalLine = lines[lines.length - 1] ?? '';
  const avatarItems=useCaptionSigns(finalLine,entries);

  return (
    <>
      <Card className="caption-card">
        <div className="captions" aria-live="polite">
          {lines.slice(-4).map((l, i) => <p key={i} className="cap-old">{l}</p>)}
          <p className="cap-now">{interim || (lines.length ? '' : on ? 'Listening… ask the other person to speak.' : 'Captions are off.')}</p>
        </div>
        {signs.length > 0 && (
          <div className="chips">
            {signs.map((s) => <button key={s.label} className="chip" onClick={() => setClip(s)}><Icon name="play" size={14} /> ISL: {s.label}</button>)}
          </div>
        )}
        {clip && <video className="sign-clip" src={clip.url} autoPlay muted playsInline onEnded={() => setClip(null)} aria-label={`Sign for ${clip.label}`} />}
        {avatarOn && avatarItems.length > 0 && <SignAvatar items={avatarItems} height={220} />}
        {avatarOn && finalLine && <p className="muted small">{avatarItems.length
          ? 'Only matching signs are shown. Read the full caption for context.'
          : 'No matching signs for this caption.'}</p>}
      </Card>
      {error && <Note kind="warn">{error}</Note>}
      {!canListen() && <Note kind="warn">This browser has no speech recognition. Use Chrome on Android, or Android's Live Transcribe app.</Note>}
      <div className="button-row">
        <Button kind={on ? 'danger' : 'primary'} big icon={on ? 'stop' : 'mic'} onClick={toggle} disabled={!canListen()}>{on ? 'Stop captions' : 'Start captions'}</Button>
        <Segmented label="Spoken language" value={lang} onChange={next => { if (on) rec.current?.stop(); setLang(next); }} options={[{ value: 'en-IN', label: 'English' }, { value: 'hi-IN', label: 'हिन्दी' }]} />
      </div>
      <p className="muted small">Ask before captioning. {p.offlineSpeech?'Speech recognition runs on this phone.':'Recognition may use an online service.'} Leaving Talk or Stop all clears the conversation.</p>
      {finalLine && <Button onClick={()=>setStudy(finalLine)}>Explore caption words</Button>}
      {finalLine && <Button onClick={()=>openBraille(finalLine)}>Read last line in Braille</Button>}
      {study && <Card><WordPlayer key={study} text={study} entries={entries} onClose={()=>setStudy('')}/></Card>}
      <More title="Alert words"><KeywordField/></More>
      <Card>
        <h2 className="card-title">Reply</h2>
        <form className="ask-row" onSubmit={(e) => { e.preventDefault(); send(reply); }}>
          <input value={reply} maxLength={600} autoComplete="off" onChange={(e) => setReply(e.target.value)} placeholder="Type for Riri to speak aloud" aria-label="Reply" />
          <button type="submit" className="mic" aria-label="Speak reply"><Icon name="sound" size={22} /></button>
        </form>
        <label className="row toggle">
          <span className="row-text"><span className="row-label">Sign known words with the 3D avatar</span><span className="row-hint">Shows individual ISL signs from the local vocabulary. Some words are skipped.</span></span>
          <input type="checkbox" role="switch" checked={avatarOn} onChange={(e) => setAvatarOn(e.target.checked)} />
          <span className="switch" aria-hidden />
        </label>
        {(lines.length > 0 || interim || reply) && <Button kind="ghost" onClick={erase}>Clear conversation</Button>}
      </Card>
      {lines.length>0 && <More title="Review conversation">
        <p>Up to 30 lines stay in this session. Open a copy in Notebook only with permission. This ends Talk and discards unsent replies.</p>
        <ol>{lines.map((line,i)=><li key={i}>{line}</li>)}</ol>
        {restricted(lines.join('\n'))||lines.join('\n').length>16000
          ? <Note>Long or sensitive conversations cannot be copied to Notebook.</Note>
          : <Button onClick={()=>openNotebook(lines.join('\n'))}>Open conversation in Notebook</Button>}
      </More>}
    </>
  );
}

/* ---------------- Text or speech -> sign (two-way, after DeepVisionTech Let'sTalkSign) ---------------- */

function TextToSign() {
  const {entries,ready}=useVocabulary();
  const [text,setText]=useState('');
  const [submitted,setSubmitted]=useState('');
  const [style,setStyle]=useState<'avatar'|'video'>('avatar');
  const [videoIndex,setVideoIndex]=useState(0);
  const [hearing,setHearing]=useState(false);
  const [error,setError]=useState('');
  const [replay,setReplay]=useState(0);
  const listener=useRef<Listener|null>(null);
  const words=useMemo(()=>storyUnits(submitted,entries.keys()),[submitted,entries]);
  const vocabulary=useMemo(()=>[...new Set([...entries.values()].map(x=>x.label))],[entries]);
  const items=useCaptionSigns(submitted,entries);
  const videos=words.flatMap(word=>{
    const clip=entries.get(word.key)?.video;
    return clip?[clip]:[];
  });
  const missing=words.filter(word=>{
    const entry=entries.get(word.key);
    return style==='avatar'?!entry?.clip:!entry?.video;
  }).map(word=>word.text);
  function reset(){
    listener.current?.stop();setError('');setHearing(false);setSubmitted('');setText('');
  }
  useEffect(()=>onStopAll(reset),[]);
  useEffect(()=>()=>listener.current?.stop(),[]);
  const show=(request:string)=>{
    const next=request.trim().slice(0,600);
    setText(next);setSubmitted(next);setError('');setVideoIndex(0);setReplay(value=>value+1);
  };
  useVoiceActions('Text to sign',[
    {say:['sign','show','translate'],acceptsRest:true,run:phrase=>show(phrase||text)},
    {say:['repeat signs','play signs'],run:()=>show(text)}
  ]);
  const mic=()=>{
    if(hearing){listener.current?.stop();return;}
    setHearing(true);setSubmitted('');setError('');
    listener.current=listen({onText:(t,final)=>{
      setText(t);if(final){listener.current?.stop();show(t);}
    },onEnd:()=>setHearing(false),onError:message=>{setError(message);setHearing(false);}});
  };

  return (
    <>
      <Card>
        <form className="ask-row" onSubmit={(e) => { e.preventDefault(); show(text); }}>
          <input value={text} maxLength={600} onChange={(e) => {setText(e.target.value);setSubmitted('');setVideoIndex(0);}} placeholder="Type or say: hello doctor thank you" aria-label="Text to sign" />
          {canListen() && <button type="button" className={`mic ${hearing ? 'on' : ''}`} onClick={mic} aria-label="Speak"><Icon name="mic" size={24} /></button>}
        </form>
        <div className="button-row">
          <Button kind="primary" disabled={hearing||!text.trim()} onClick={()=>show(text)}>{submitted?'Replay signs':'Show signs'}</Button>
          {!text&&<Button disabled={hearing} onClick={()=>show('Hello doctor')}>Try a greeting</Button>}
          {text&&<Button onClick={reset}>Clear text</Button>}
        </div>
        {error&&<Note kind="warn">{error}</Note>}
        {!ready&&<p role="status">Loading saved signs…</p>}
        <Segmented label="Show as" value={style} onChange={next=>{setStyle(next);setVideoIndex(0);}} options={[{ value: 'avatar', label: '3D avatar' }, { value: 'video', label: 'Signer video' }]} />
        {items.length > 0 && style === 'avatar' && <SignAvatar key={replay} items={items} height={320} />}
        {videos.length > 0 && style === 'video' && videos[videoIndex] && (
          <video key={replay+'-'+videoIndex+'-'+videos[videoIndex].url} className="sign-clip" src={videos[videoIndex].url} autoPlay muted playsInline onEnded={() => setVideoIndex((i) => (i + 1) % videos.length)} aria-label={`Sign: ${videos[videoIndex].label}`} />
        )}
        {ready&&submitted&&!words.length&&<p role="status">Enter a word to look up its sign.</p>}
        {ready&&missing.length>0&&<p className="muted small" role="status">{style==='avatar'?'Not in the vocabulary yet':'No signer video available'} · {missing.join(', ')}</p>}
      </Card>
      <More title={`Vocabulary (${vocabulary.length} signs)`}>
        <div className="chips">{vocabulary.map((v) => <button key={v} className="chip" onClick={() => { const t = `${text} ${v}`.trim(); setText(t); show(t); }}>{v}</button>)}</div>
      </More>
      <Note>Every movement is replayed from a real ISL signer's recording (INCLUDE dataset) or a phrase you taught. One sign language and a small vocabulary; a deaf signer should validate each sign before use.</Note>
    </>
  );
}

/* ---------------- Phrase board ---------------- */

function Phrases({draftReply}:{draftReply:(phrase:string)=>void}) {
  const profile = useProfile();
  const [aloud, setAloud] = useState(false);
  const [shown, setShown] = useState<string | null>(null);
  const [custom, setCustom] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem('guide.phrases.v1') ?? '[]'); } catch { return []; } });
  const [draft, setDraft] = useState('');
  useEffect(() => onStopAll(() => { setShown(null); setDraft(''); setAloud(false); }), []);
  const say = (t: string) => { setShown(t); if (aloud) speak(t, { force: true, interrupt: true }); if (profile.vibration) vibrate([40]); };

  if (shown) {
    return (
      <div className="show-card" role="dialog" aria-label="Show phrase" style={{overflowY:'auto'}}>
        <button type="button" className="show-text" style={{background:'none',color:'inherit',border:0,maxWidth:'100%',overflowWrap:'anywhere'}}
          onClick={()=>setShown(null)} aria-label={`${shown}. Tap to close.`}>{shown}</button>
        <span className="muted">{aloud ? 'Speech enabled' : 'Shown silently'}</span>
        <Button onClick={()=>draftReply(shown)}>Add to reply</Button>
        <Button onClick={()=>setShown(null)}>Close phrase</Button>
      </div>
    );
  }
  return (
    <>
      <Toggle label="Speak selected phrases aloud" checked={aloud} onChange={setAloud} />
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

function SignRecognizer({draftReply}:{draftReply:(phrase:string)=>void}) {
  const cam = useCamera('user');
  const [refs, setRefs] = useState<ReferenceSign[]>([]);
  const [taught, setTaught] = useState<LearnedSign[]>(loadTaught);
  const [phase, setPhase] = useState<'idle' | 'count' | 'capture' | 'thinking'>('idle');
  const [count, setCount] = useState(3);
  const [result, setResult] = useState<{ text: string; ok: boolean; detail?: string } | null>(null);
  const [candidates, setCandidates] = useState<{ label: string; d: number }[]>([]);
  const [teachLabel, setTeachLabel] = useState(suggestedWord);
  const requested = useRef(!!teachLabel);
  useEffect(clearSuggestion,[]);
  const [teachClips, setTeachClips] = useState<Clip[]>([]);
  const [msg, setMsg] = useState('');
  const [tracking, setTracking] = useState({ hands: 0, body: false });
  const overlay = useRef<HTMLCanvasElement>(null);
  const capturing = useRef<TimedFrame[] | null>(null);
  const session = useRef<ResourceOwner | null>(null);
  const capture = useRef<ResourceOwner | null>(null);
  const [ready, setReady] = useState(false);
  const [speakMatch,setSpeakMatch]=useState(false);
  useEffect(() => () => { session.current?.release(); capture.current?.release(); }, []);
  useEffect(() => onStopAll(() => {
    setMsg(''); setReady(false); setPhase('idle'); setTeachClips([]); setTeachLabel(''); setResult(null); setCandidates([]);setSpeakMatch(false);
  }), []);
  useEffect(() => {
    if (!cam.running) { capture.current?.release(); setPhase('idle'); }
  }, [cam.running]);

  useEffect(() => { referenceSigns().then(setRefs).catch((e) => setMsg(`Reference signs could not load: ${e.message}`)); }, []);

  const startCamera = async () => {
    const owner = ownResource('sign', { exclusive: true });
    session.current = owner;
    setReady(false);
    if (await cam.start('user')) {
      if (!owner.active) return;
      setMsg('Loading hand and body models…');
      try {
        await Promise.all([handLandmarker(), poseLandmarker()]);
        if (owner.active) { setReady(true); setMsg(''); }
      } catch (e: any) {
        if (owner.active) { cam.stop(); owner.release(); setMsg(`Models could not load: ${e.message}`); }
      }
    } else owner.release();
  };

  // Landmark loop: runs while the camera is on; records frames during a capture.
  useFrameLoop(cam.running && ready, cam.videoRef, 15, async (v, now) => {
      const owner = session.current;
      const [hl, pl] = await Promise.all([handLandmarker(), poseLandmarker()]);
      if (!owner?.active || !v.srcObject) return;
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

  const record = (): Promise<Clip | null | undefined> => new Promise((resolve) => {
    if (!ready || !cam.running) { resolve(undefined); return; }
    const owner = ownResource('sign-capture', { exclusive: true });
    if (!owner.active) { resolve(undefined); return; }
    capture.current = owner;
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
      const finish = setTimeout(() => {
        const frames = capturing.current ?? [];
        capturing.current = null;
        setPhase('thinking');
        resolve(makeClip(frames));
        owner.release();
      }, CAPTURE_MS);
      owner.cleanup(() => clearTimeout(finish));
    }, 800);
    owner.cleanup(() => { clearInterval(iv); capturing.current = null; resolve(undefined); });
  });

  const recognise = async () => {
    const clip = await record();
    if (clip === undefined) return;
    setPhase('idle');
    if (!clip) { setResult({ text: 'I could not see your hands and shoulders clearly.', ok: false, detail: 'Sit back so your upper body fits in the picture, with good light, and sign once.' }); return; }
    const m = matchVocabulary(clip, taught, refs);
    setCandidates(topCandidates(clip, taught, refs));
    if (m) {
      setResult({ text: m.label, ok: true, detail: `${m.source === 'personal' ? 'Your taught phrase' : 'INCLUDE reference sign'} · confidence ${Math.round(m.confidence * 100)}%` });
      if(speakMatch && !feedback.current)void speak(m.label, { force: true, interrupt: true });
    } else {
      setResult({ text: 'Not sure, please repeat.', ok: false, detail: 'Or select a possible meaning to review it first.' });
    }
  };

  const recordExample = async () => {
    if (!teachLabel.trim()) { setMsg('Type the phrase first.'); return; }
    const clip = await record();
    if (clip === undefined) return;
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
    if (next.length>50) {setMsg('Saved signs are full. Remove one phrase before adding another.');return;}
    try { saveTaught(next); } catch {setMsg('Could not save this phrase. Check device storage.');return;}
    setTaught(next);
    announce(`Saved the sign for ${teachLabel.trim()}.`);
    setTeachLabel(''); setTeachClips([]); setMsg('');
  };

  return (
    <>
      <Card className="camera-card">
        <div className="camera">
          <video ref={cam.videoRef} playsInline muted aria-hidden className="mirror" />
          <canvas ref={overlay} className="mirror" aria-hidden />
          {!cam.running && <div className="camera-idle"><p>Prop the phone up facing you, about an arm's length away, so your head, shoulders and hands are in view.</p></div>}
          {phase === 'count' && <div className="countdown">{count}</div>}
          {phase === 'capture' && <div className="countdown rec">Sign now</div>}
          {cam.running && <div className="camera-status"><Pill kind={tracking.body ? 'ok' : 'warn'}>{tracking.body ? 'Shoulders seen' : 'Move back'}</Pill><Pill kind={tracking.hands ? 'ok' : 'warn'}>{tracking.hands} hand{tracking.hands === 1 ? '' : 's'}</Pill></div>}
        </div>
      </Card>
      {(cam.error || msg) && <Note kind={cam.error ? 'warn' : 'info'}>{cam.error || msg}</Note>}
      <Toggle label="Speak matches automatically" checked={speakMatch} onChange={setSpeakMatch}
        hint="Off by default. Check the result before speaking about health, money or emergencies."/>
      {!cam.running
        ? <Button kind="primary" big icon="camera" onClick={startCamera}>Open camera</Button>
        : <Button kind="primary" big icon="hand" onClick={recognise} disabled={!ready || phase !== 'idle' || !refs.length}>{phase === 'idle' ? 'Recognise a sign' : 'Watching…'}</Button>}

      {result && (
        <Card>
          <Big className={result.ok ? '' : 'warn'}>{result.text}</Big>
          {result.ok && <div className="button-row">
            <Button onClick={()=>draftReply(result.text)}>Add to reply</Button>
            <Button onClick={()=>{if(!feedback.current)void speak(result.text,{force:true,interrupt:true});}}>Speak this sign</Button>
          </div>}
          {result.detail && <p className="muted small center">{result.detail}</p>}
          {candidates.length > 0 && (
            <div className="chips">
              {candidates.map((c) => <button key={c.label} className="chip" onClick={() => { setResult({ text: c.label, ok: true, detail: 'Chosen by you' }); }}>{c.label}</button>)}
            </div>
          )}
        </Card>
      )}

      <More title="Teach a new phrase" open={requested.current || undefined}>
        <p className="muted small">Record the same sign two or three times. Your phrases are matched first and stay on this phone.</p>
        <Field label="Phrase" value={teachLabel} onChange={(v) => { setTeachLabel(v); setTeachClips([]); }} placeholder="I need my medicine" />
        <div className="button-row">
          <Button icon="hand" onClick={recordExample} disabled={!cam.running || phase !== 'idle' || teachClips.length >= 3}>Record example {Math.min(3, teachClips.length + 1)}</Button>
          <Button kind="primary" onClick={saveTaughtSign} disabled={teachClips.length < 2}>Save phrase</Button>
        </div>
        {taught.length > 0 && (
          <ul className="list">
            {taught.map((s) => (
              <li key={s.id} className="list-row"><span>{s.label} <span className="muted small">({s.examples.length} examples)</span></span>
                <button className="icon-btn" aria-label={`Delete ${s.label}`} onClick={() => { const n = taught.filter((x) => x.id !== s.id); try {saveTaught(n);setTaught(n);} catch {setMsg('Could not remove this phrase.');} }}><Icon name="trash" size={20} /></button></li>
            ))}
          </ul>
        )}
      </More>

      <Note>Recognises isolated signs only, not sentences: {refs.length ? `${refs.length} reference signs from the INCLUDE dataset` : 'loading reference signs'} plus your own phrases. Accuracy has not been measured with independent signers yet. For important conversations, use a human ISL interpreter.</Note>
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
