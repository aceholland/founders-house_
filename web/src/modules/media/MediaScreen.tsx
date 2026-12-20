import { useEffect, useRef, useState } from 'react';
import { onStopAll } from '../../core/feedback';
import { ownResource, type ResourceOwner } from '../../core/resources';
import { asset } from '../../core/models';
import lessonCaptions from '../../../../app/src/main/assets/lesson/school.vtt?raw';
import { Big, Button, Card, More, Note, Screen, Segmented, Toggle } from '../../ui/kit';
import { useVocabulary, type SignEntry } from '../sign/vocabulary';
import { matchingTerms } from '../sign/words';
import { useRoute } from '../../core/nav';
import { WordPlayer } from './WordPlayer';
import { StoryShelf } from './StoryShelf';
import { SignAvatar } from '../sign/SignAvatar';
import { SignedPlayback } from '../see/SignedPlayback';

import { useVoiceActions } from '../../core/voice';

/*
 * Signed media (sections 3.3 and 9.3 H3). Captions are the base layer; when a caption contains
 * a word from the bundled ISL vocabulary, a clip recorded by a real signer plays in the corner.
 * One sign language (ISL) with a limited vocabulary: the rest is roadmap.
 */

interface Cue { start: number; end: number; text: string }

function toSeconds(t: string) {
  const match = /^(?:(\d+):)?([0-5]\d):([0-5]\d)(?:[.,](\d{1,3}))?$/.exec(t.trim());
  if (!match) return NaN;
  return Number(match[1] ?? 0) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number('0.' + (match[4] ?? 0));
}

/** Ignore malformed blocks instead of treating a truncated file as a valid caption. */
export function parseSubtitles(text: string): Cue[] {
  const cues: Cue[] = [];
  for (const b of text.replace(/\r/g, '').split(/\n[ \t]*\n+/)) {
    const lines = b.split('\n').map(line => line.trim()).filter(Boolean);
    const i = lines.findIndex(line => line.includes('-->'));
    if (i < 0) continue;
    const [a, z] = lines[i].split('-->');
    const start = toSeconds(a), end = toSeconds(z.trim().split(/\s+/)[0]);
    const caption = lines.slice(i + 1).join(' ').replace(/<[^>]+>/g, '').trim();
    if (Number.isFinite(start) && end > start && caption) cues.push({ start, end, text: caption });
  }
  return cues.sort((a, b) => a.start - b.start);
}

export function MediaScreen() {
  const {params} = useRoute();
  const [tab, setTab] = useState<'watch' | 'dictionary' | 'stories'>(params.get('view')==='stories'?'stories':'watch');
  useEffect(()=>{if(params.get('view')==='stories')setTab('stories');},[params]);
  useVoiceActions('Signed media',[
    {say:['stories','story library'],run:()=>setTab('stories')},
    {say:['watch','video lesson'],run:()=>setTab('watch')},
    {say:['dictionary','sign dictionary'],run:()=>setTab('dictionary')}
  ]);
  return (
    <Screen title="Signed media" subtitle="Captions with ISL clips for classes and news" tone="hearing" icon="video">
      <Segmented label="View" value={tab} onChange={setTab} options={[{ value: 'watch', label: 'Watch' }, { value:'stories',label:'Stories' }, { value: 'dictionary', label: 'Sign dictionary' }]} />
      {tab === 'watch' ? <Watch /> : tab==='stories' ? <StoryShelf/> : <Dictionary />}
      <SignedPlayback/>
    </Screen>
  );
}

function Watch() {
  const video = useRef<HTMLVideoElement>(null);
  const [src, setSrc] = useState(asset('lesson/school.mp4'));
  const [title, setTitle] = useState('Practice class (20 seconds)');
  const [cues, setCues] = useState<Cue[]>(()=>parseSubtitles(lessonCaptions));
  const [current, setCurrent] = useState('');
  const {entries} = useVocabulary();
  const [explore,setExplore] = useState('');
  const [sign, setSign] = useState<SignEntry | null>(null);
  const [overlay, setOverlay] = useState(true);
  const [big, setBig] = useState(true);
  const [style, setStyle] = useState<'video' | 'avatar'>('avatar');
  const queue = useRef<SignEntry[]>([]);
  const playing = useRef<ResourceOwner | null>(null);
  const captions = useRef<ResourceOwner | null>(null);
  const [error, setError] = useState('');
  const videoFile = useRef<HTMLInputElement>(null);
  const subFile = useRef<HTMLInputElement>(null);

  const endSign = () => { queue.current = []; setSign(null); };
  const pause = () => {
    playing.current?.release();
    video.current?.pause();
    endSign();
  };

  useEffect(() => onStopAll(()=>{pause();setExplore('');}), []);
  useEffect(() => () => { playing.current?.release(); captions.current?.release(); }, []);
  useEffect(() => {
    if (src.startsWith('blob:')) return () => URL.revokeObjectURL(src);
  }, [src]);

  const readSubtitles = async (file: File) => {
    captions.current?.release();
    pause();
    setError(''); setCurrent(''); setExplore(''); setCues([]);
    const owner = captions.current = ownResource('subtitles');
    try {
      const value = await file.text();
      if (!owner.active) return;
      const lines = parseSubtitles(value);
      if (!lines.length) throw Error();
      setCues(lines);
    } catch {
      if (owner.active) setError('No readable captions. Choose a VTT or SRT file.');
    } finally { owner.release(); }
  };

  const onTime = (force = false) => {
    const t = video.current?.currentTime ?? 0;
    const text = cues.find(c => t >= c.start && t < c.end)?.text ?? '';
    if (text !== current || force) {
      setCurrent(text);
      const found = playing.current?.active && overlay && text ? matchingTerms(text, entries) : [];
      queue.current = found.slice(1);
      setSign(found[0] ?? null);
    }
  };

  const play = () => {
    const player = video.current;
    if (!player || player.paused) return;
    setExplore('');
    const owner = playing.current = ownResource('media', { exclusive: true });
    owner.cleanup(() => { player.pause(); endSign(); });
    onTime(true);
  };

  const study = (value:string) => { if(value){pause();setExplore(value);} };
  const jump = (cue:Cue) => {
    if (!video.current) return;
    pause(); video.current.currentTime=cue.start;
    setCurrent(cue.text); setExplore(cue.text);
  };
  useVoiceActions('Watch', [
    { say:['explore words','study caption'],run:()=>study(current) },
    { say:['first caption'],run:()=>{if(cues[0])jump(cues[0]);} },
    { say: ['play', 'start video'], run: () => void video.current?.play().catch(() => setError('Playback unavailable. Choose a video file.')) },
    { say: ['pause', 'pause video'], run: pause },
    { say: ['sign clips on', 'signs on'], run: () => setOverlay(true) },
    { say: ['sign clips off', 'signs off'], run: () => setOverlay(false) }
  ]);
  const nextSign = () => { if (playing.current?.active) setSign(queue.current.shift() ?? null); };
  const avatar = sign?.clip;

  return (
    <>
      <Card className="camera-card">
        <div className="player">
          <video ref={video} src={src} controls playsInline onTimeUpdate={() => onTime()} onSeeked={() => onTime(true)}
            onPlay={play} onPause={pause} onEnded={pause} onError={() => setError('Video unavailable. Choose the file again.')} aria-label={title} />
          {overlay && sign?.video && (style === 'video' || !avatar) && (
            <div className="pip">
              <video key={sign.video.url} src={sign.video.url} autoPlay muted playsInline onEnded={nextSign} aria-label={`ISL sign: ${sign.label}`} />
              <span>{sign.label}</span>
            </div>
          )}
          {overlay && sign && (style === 'avatar' || !sign.video) && avatar && (
            <div className="pip pip-avatar">
              <SignAvatar key={sign.label} items={[{ label: sign.label, clip: avatar }]} loop={false} height={170} onDone={nextSign} />
            </div>
          )}
        </div>
        {error && <Note kind="warn">{error}</Note>}
        <Big className={big ? 'caption-big' : ''}>{current || ' '}</Big>
        <Button disabled={!current} onClick={()=>study(current)}>Explore words</Button>
      </Card>
      {explore && <Card><WordPlayer key={explore} text={explore} entries={entries} onClose={()=>setExplore('')}/></Card>}
      {cues.length>0 && <More title="Lesson captions">
        <p className="muted small">Select a caption to pause, jump to that point and explore individual words.</p>
        <div className="reading-transcript">
          {cues.map((cue,i)=><Button key={i} onClick={()=>jump(cue)}>{Math.floor(cue.start/60)}:{String(Math.floor(cue.start%60)).padStart(2,'0')} · {cue.text}</Button>)}
        </div>
      </More>}
      <Card>
        <Toggle label="Sign language clips" hint="Plays an ISL clip when a caption word is in the vocabulary" checked={overlay} onChange={setOverlay} />
        <Toggle label="Large captions" checked={big} onChange={setBig} />
        <div className="row-wrap"><span className="row-label">Sign as</span>
          <Segmented label="Sign style" value={style} onChange={setStyle} options={[{ value: 'avatar', label: '3D avatar' }, { value: 'video', label: 'Signer video' }]} />
        </div>
      </Card>
      <More title="Watch your own video">
        <p className="muted small">Choose a video and its subtitle file (.vtt or .srt). Everything stays on this device.</p>
        <div className="button-row">
          <Button onClick={() => videoFile.current?.click()}>Choose video</Button>
          <Button onClick={() => subFile.current?.click()}>Choose subtitles</Button>
        </div>
        <input ref={videoFile} type="file" accept="video/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) {
          captions.current?.release(); pause(); setError(''); setCurrent(''); setExplore('');
          setSrc(URL.createObjectURL(f)); setTitle(f.name); setCues([]); e.target.value = '';
        } }} />
        <input ref={subFile} type="file" accept=".vtt,.srt,text/vtt" hidden onChange={e => { const file = e.target.files?.[0]; if (file) void readSubtitles(file); e.target.value = ''; }} />
        <p className="muted small">Now playing: {title} · {cues.length} captions</p>
      </More>
      <Note>Known caption words use INCLUDE examples or signs you taught in Talk. Choose Explore words for Braille or to teach a missing word.</Note>
    </>
  );
}

function Dictionary() {
  const {entries,ready}=useVocabulary();
  const [q,setQ]=useState('');
  const [open,setOpen]=useState<SignEntry|null>(null);
  const [asAvatar,setAsAvatar]=useState(false);
  const [take,setTake]=useState(0);
  useEffect(()=>onStopAll(()=>setOpen(null)),[]);
  const urls=open?.video ? [open.video.url,...(open.video.alternatives??[])] : [];
  const list=[...new Set([...entries].filter(([key])=>key.includes(q.trim().toLowerCase().normalize('NFKC'))).map(([,entry])=>entry))];
  const select=(item:SignEntry)=>{setOpen(item);setTake(0);setAsAvatar(!item.video);};
  useVoiceActions('Sign dictionary',[
    {say:['show sign','sign'], acceptsRest:true,run:rest=>{const entry=entries.get(rest);if(entry)select(entry);else setQ(rest);}}
  ]);
  return <>
    <Card>
      <input className="search" value={q} onChange={e=>setQ(e.target.value)} placeholder="Search in English or हिन्दी" aria-label="Search signs"/>
      {ready && !list.length && <p role="status">No clips found. Try another word.</p>}
      {open && <div className="dict-player">
        {asAvatar && open.clip ? <SignAvatar items={[{label:open.label,clip:open.clip}]} height={300}/>
          : <video key={urls[take]} src={urls[take]} autoPlay loop muted playsInline controls aria-label={'ISL sign: '+open.label}/>}
        <div className="row-between"><Big>{open.label}</Big>{open.clip && open.video &&
          <button className="link-btn" onClick={()=>setAsAvatar(!asAvatar)}>{asAvatar?'Show video':'Show 3D avatar'}</button>}</div>
        {!asAvatar && urls.length>1 && <div className="chips">{urls.map((url,i)=>
          <button key={url} className="chip" aria-pressed={i===take} onClick={()=>setTake(i)}>Example {i+1}</button>)}</div>}
      </div>}
      <div className="phrase-grid">
        {list.map(item=><button key={item.label} className={'phrase '+(open===item?'on':'')} onClick={()=>select(item)}>
          {item.label}{item.personal?' · Yours':''}</button>)}
      </div>
    </Card>
    <Note>Reference recordings come from the INCLUDE Indian Sign Language dataset. Personal examples show the movements taught on this device.</Note>
  </>;
}
