import { useEffect, useRef, useState } from 'react';
import { asset } from '../../core/models';
import { Big, Button, Card, More, Note, Screen, Segmented, Toggle } from '../../ui/kit';
import { referenceSigns, signsInText, signVideos, SignVideo } from '../sign/library';
import { SignAvatar } from '../sign/SignAvatar';
import type { ReferenceSign } from '../sign/signs';
import { useVoiceActions } from '../../core/voice';

/*
 * Signed media (sections 3.3 and 9.3 H3). Captions are the base layer; when a caption contains
 * a word from the bundled ISL vocabulary, a clip recorded by a real signer plays in the corner.
 * One sign language (ISL) with a limited vocabulary: the rest is roadmap.
 */

interface Cue { start: number; end: number; text: string }

function toSeconds(t: string) {
  const parts = t.trim().replace(',', '.').split(':').map(Number);
  return parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts[0] * 60 + parts[1];
}

/** Parses WebVTT or SRT subtitles. */
export function parseSubtitles(text: string): Cue[] {
  const cues: Cue[] = [];
  const blocks = text.replace(/\r/g, '').split(/\n\n+/);
  for (const b of blocks) {
    const lines = b.split('\n').filter(Boolean);
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) continue;
    const [a, z] = lines[i].split('-->');
    cues.push({ start: toSeconds(a), end: toSeconds(z.split(' ').filter(Boolean)[0]), text: lines.slice(i + 1).join(' ').replace(/<[^>]+>/g, '') });
  }
  return cues;
}

export function MediaScreen() {
  const [tab, setTab] = useState<'watch' | 'dictionary'>('watch');
  return (
    <Screen title="Signed media" subtitle="Captions with ISL clips for classes and news" tone="hearing" icon="video">
      <Segmented label="View" value={tab} onChange={setTab} options={[{ value: 'watch', label: 'Watch' }, { value: 'dictionary', label: 'Sign dictionary' }]} />
      {tab === 'watch' ? <Watch /> : <Dictionary />}
    </Screen>
  );
}

function Watch() {
  const video = useRef<HTMLVideoElement>(null);
  const [src, setSrc] = useState(asset('lesson/school.mp4'));
  const [title, setTitle] = useState('Practice class (20 seconds)');
  const [cues, setCues] = useState<Cue[]>([]);
  const [current, setCurrent] = useState('');
  const [lib, setLib] = useState<SignVideo[]>([]);
  const [sign, setSign] = useState<SignVideo | null>(null);
  const [overlay, setOverlay] = useState(true);
  const [big, setBig] = useState(true);
  const [style, setStyle] = useState<'video' | 'avatar'>('avatar');
  const [refs, setRefs] = useState<ReferenceSign[]>([]);
  const queue = useRef<SignVideo[]>([]);
  const videoFile = useRef<HTMLInputElement>(null);
  const subFile = useRef<HTMLInputElement>(null);

  useEffect(() => { signVideos().then(setLib).catch(() => undefined); referenceSigns().then(setRefs).catch(() => undefined); }, []);
  useEffect(() => {
    if (src.startsWith('blob:')) return;
    fetch(asset('lesson/school.vtt')).then((r) => r.text()).then((t) => setCues(parseSubtitles(t))).catch(() => undefined);
  }, [src]);

  const onTime = () => {
    const t = video.current?.currentTime ?? 0;
    const cue = cues.find((c) => t >= c.start && t < c.end);
    const text = cue?.text ?? '';
    if (text !== current) {
      setCurrent(text);
      if (overlay && text) {
        const found = signsInText(text, lib);
        if (found.length) { queue.current = found.slice(1); setSign(found[0]); }
      }
    }
  };

  useVoiceActions('Signed media', [
    { say: ['play', 'start video'], run: () => void video.current?.play() },
    { say: ['pause', 'pause video'], run: () => video.current?.pause() },
    { say: ['sign clips on', 'signs on'], run: () => setOverlay(true) },
    { say: ['sign clips off', 'signs off'], run: () => setOverlay(false) }
  ]);
  const nextSign = () => { const n = queue.current.shift(); setSign(n ?? null); };

  return (
    <>
      <Card className="camera-card">
        <div className="player">
          <video ref={video} src={src} controls playsInline onTimeUpdate={onTime} aria-label={title} />
          {overlay && sign && style === 'video' && (
            <div className="pip">
              <video key={sign.url} src={sign.url} autoPlay muted playsInline onEnded={nextSign} aria-label={`ISL sign: ${sign.label}`} />
              <span>{sign.label}</span>
            </div>
          )}
          {overlay && sign && style === 'avatar' && refs.some((r) => r.label.toLowerCase() === sign.label.toLowerCase()) && (
            <div className="pip pip-avatar">
              <SignAvatar key={sign.label} items={[{ label: sign.label, clip: refs.find((r) => r.label.toLowerCase() === sign.label.toLowerCase())!.examples[0] }]} loop={false} height={170} onDone={nextSign} />
            </div>
          )}
        </div>
        <Big className={big ? 'caption-big' : ''}>{current || ' '}</Big>
      </Card>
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
        <input ref={videoFile} type="file" accept="video/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) { setSrc(URL.createObjectURL(f)); setTitle(f.name); setCues([]); } }} />
        <input ref={subFile} type="file" accept=".vtt,.srt,text/vtt" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (f) setCues(parseSubtitles(await f.text())); }} />
        <p className="muted small">Now playing: {title} · {cues.length} captions</p>
      </More>
      <Note>Live captions for phone videos and reels are best done by Android Live Caption. This view adds signed clips for a small, signer-validated vocabulary.</Note>
    </>
  );
}

function Dictionary() {
  const [lib, setLib] = useState<SignVideo[]>([]);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<SignVideo | null>(null);
  const [refs, setRefs] = useState<ReferenceSign[]>([]);
  const [asAvatar, setAsAvatar] = useState(false);
  useEffect(() => { signVideos().then(setLib).catch(() => undefined); referenceSigns().then(setRefs).catch(() => undefined); }, []);
  const ref = open ? refs.find((r) => r.label.toLowerCase() === open.label.toLowerCase()) : undefined;
  const list = lib.filter((s) => s.label.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <Card>
        <input className="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search signs" aria-label="Search signs" />
        {open && (
          <div className="dict-player">
            {asAvatar && ref ? <SignAvatar items={[{ label: open.label, clip: ref.examples[0] }]} height={300} />
              : <video key={open.url} src={open.url} autoPlay loop muted playsInline controls aria-label={`ISL sign: ${open.label}`} />}
            <div className="row-between"><Big>{open.label}</Big>{ref && <button className="link-btn" onClick={() => setAsAvatar(!asAvatar)}>{asAvatar ? 'Show video' : 'Show 3D avatar'}</button>}</div>
          </div>
        )}
        <div className="phrase-grid">
          {list.map((s) => <button key={s.label} className={`phrase ${open === s ? 'on' : ''}`} onClick={() => setOpen(s)}>{s.label}</button>)}
        </div>
      </Card>
      <Note>Clips are authentic recordings from the INCLUDE Indian Sign Language dataset. See the attribution file in the licences folder.</Note>
    </>
  );
}
