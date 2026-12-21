import { useEffect, useRef, useState } from 'react';
import { onStopAll } from '../../core/feedback';
import { ownResource, type ResourceOwner } from '../../core/resources';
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
  const playing = useRef<ResourceOwner | null>(null);
  const captions = useRef<ResourceOwner | null>(null);
  const [error, setError] = useState('');
  const videoFile = useRef<HTMLInputElement>(null);
  const subFile = useRef<HTMLInputElement>(null);

  useEffect(() => { signVideos().then(setLib).catch(() => undefined); referenceSigns().then(setRefs).catch(() => undefined); }, []);
  const endSign = () => { queue.current = []; setSign(null); };
  const pause = () => {
    playing.current?.release();
    video.current?.pause();
    endSign();
  };

  useEffect(() => onStopAll(pause), []);
  useEffect(() => () => { playing.current?.release(); captions.current?.release(); }, []);
  useEffect(() => {
    if (src.startsWith('blob:')) return () => URL.revokeObjectURL(src);
    const owner = captions.current = ownResource('subtitles');
    const controller = new AbortController();
    owner.cleanup(() => controller.abort());
    fetch(asset('lesson/school.vtt'), { signal: controller.signal })
      .then(r => { if (!r.ok) throw Error(); return r.text(); })
      .then(t => { if (owner.active) setCues(parseSubtitles(t)); })
      .catch(() => { if (owner.active) setError('Lesson captions unavailable. You can choose your own subtitle file.'); })
      .finally(owner.release);
    return owner.release;
  }, [src]);

  const readSubtitles = async (file: File) => {
    captions.current?.release();
    pause();
    setError(''); setCurrent(''); setCues([]);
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
      const found = playing.current?.active && overlay && text ? signsInText(text, lib) : [];
      queue.current = found.slice(1);
      setSign(found[0] ?? null);
    }
  };

  const play = () => {
    const player = video.current;
    if (!player || player.paused) return;
    const owner = playing.current = ownResource('media', { exclusive: true });
    owner.cleanup(() => { player.pause(); endSign(); });
    onTime(true);
  };

  useVoiceActions('Signed media', [
    { say: ['play', 'start video'], run: () => void video.current?.play().catch(() => setError('Playback unavailable. Choose a video file.')) },
    { say: ['pause', 'pause video'], run: pause },
    { say: ['sign clips on', 'signs on'], run: () => setOverlay(true) },
    { say: ['sign clips off', 'signs off'], run: () => setOverlay(false) }
  ]);
  const nextSign = () => { if (playing.current?.active) setSign(queue.current.shift() ?? null); };
  const avatar = sign && refs.find(r => r.label.toLowerCase() === sign.label.toLowerCase())?.examples[0];

  return (
    <>
      <Card className="camera-card">
        <div className="player">
          <video ref={video} src={src} controls playsInline onTimeUpdate={() => onTime()} onSeeked={() => onTime(true)}
            onPlay={play} onPause={pause} onEnded={pause} onError={() => setError('Video unavailable. Choose the file again.')} aria-label={title} />
          {overlay && sign && (style === 'video' || !avatar) && (
            <div className="pip">
              <video key={sign.url} src={sign.url} autoPlay muted playsInline onEnded={nextSign} aria-label={`ISL sign: ${sign.label}`} />
              <span>{sign.label}</span>
            </div>
          )}
          {overlay && sign && style === 'avatar' && avatar && (
            <div className="pip pip-avatar">
              <SignAvatar key={sign.label} items={[{ label: sign.label, clip: avatar }]} loop={false} height={170} onDone={nextSign} />
            </div>
          )}
        </div>
        {error && <Note kind="warn">{error}</Note>}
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
        <input ref={videoFile} type="file" accept="video/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) {
          captions.current?.release(); pause(); setError(''); setCurrent('');
          setSrc(URL.createObjectURL(f)); setTitle(f.name); setCues([]); e.target.value = '';
        } }} />
        <input ref={subFile} type="file" accept=".vtt,.srt,text/vtt" hidden onChange={e => { const file = e.target.files?.[0]; if (file) void readSubtitles(file); e.target.value = ''; }} />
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
  useEffect(() => onStopAll(() => setOpen(null)), []);
  const ref = open ? refs.find((r) => r.label.toLowerCase() === open.label.toLowerCase()) : undefined;
  const list = lib.filter((s) => s.label.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <Card>
        <input className="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search signs" aria-label="Search signs" />
        {!list.length && <p role="status">No clips found. Try another word.</p>}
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
