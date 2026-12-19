import { useRef, useState } from 'react';
import { announce } from '../../core/feedback';
import { Facing, useCamera, useFrameLoop } from '../../core/camera';
import { vibrate } from '../../core/haptics';
import { faceLandmarker, videoTs } from '../../core/models';
import { tone } from '../../core/spatial';
import { Big, Button, Card, More, Note, Screen, Segmented, Toggle } from '../../ui/kit';
import { KnownPeople } from './KnownPeople';
import { useVoiceActions } from '../../core/voice';

/*
 * Social context cues (sections 2.5 and 9.2 V5), after Huawei Facing Emotions: short, quiet
 * cues instead of sentences. Opt-in, nothing stored, no identity recognition. The expression
 * signal is a small linear rule on MediaPipe face blendshapes, describing visible facial
 * movement only (it cannot know how someone feels).
 */

type Expr = 'neutral' | 'smiling' | 'surprised' | 'frowning' | 'talking';

const CUES: Record<Expr, { freq: number; vib: number[]; text: string }> = {
  neutral: { freq: 0, vib: [], text: 'neutral face' },
  smiling: { freq: 880, vib: [40, 60, 40], text: 'smiling' },
  surprised: { freq: 1175, vib: [120], text: 'eyebrows raised, mouth open' },
  frowning: { freq: 392, vib: [200], text: 'frowning' },
  talking: { freq: 660, vib: [20, 40, 20, 40, 20], text: 'talking' }
};

function get(c: { categoryName: string; score: number }[], n: string) { return c.find((x) => x.categoryName === n)?.score ?? 0; }

export function classifyExpression(c: { categoryName: string; score: number }[], jawHistory: number[]): Expr {
  const smile = (get(c, 'mouthSmileLeft') + get(c, 'mouthSmileRight')) / 2;
  const frown = (get(c, 'mouthFrownLeft') + get(c, 'mouthFrownRight')) / 2 + (get(c, 'browDownLeft') + get(c, 'browDownRight')) / 4;
  const brows = get(c, 'browInnerUp');
  const jaw = get(c, 'jawOpen');
  const eyesWide = (get(c, 'eyeWideLeft') + get(c, 'eyeWideRight')) / 2;
  if (smile > 0.45) return 'smiling';
  if (brows > 0.45 && (jaw > 0.3 || eyesWide > 0.3)) return 'surprised';
  if (frown > 0.35) return 'frowning';
  if (jawHistory.length > 8) {
    const mean = jawHistory.reduce((a, b) => a + b, 0) / jawHistory.length;
    const variance = jawHistory.reduce((a, b) => a + (b - mean) ** 2, 0) / jawHistory.length;
    if (variance > 0.004) return 'talking';
  }
  return 'neutral';
}

export function SocialScreen() {
  const [consent, setConsent] = useState(() => localStorage.getItem('guide.social.consent') === 'yes');
  const [facing, setFacing] = useState<Facing>('environment');
  const [cue, setCue] = useState<'tone' | 'vibration' | 'both'>('vibration');
  const [faces, setFaces] = useState<{ expr: Expr; side: string }[]>([]);
  const [speakChanges, setSpeakChanges] = useState(false);
  const cam = useCamera(facing);
  const stable = useRef<{ expr: Expr; since: number; cued: Expr }>({ expr: 'neutral', since: 0, cued: 'neutral' });
  const jaw = useRef<number[]>([]);

  const start = async (which: Facing = facing) => {
    if (!consent) { announce('Review the camera consent first.'); return; }
    if (cam.pending) return;
    setFaces([]);
    jaw.current = [];
    stable.current = { expr: 'neutral', since: 0, cued: 'neutral' };
    if (await cam.start(which, faceLandmarker)) announce('Face cues on.');
  };
  const switchCamera = (which: Facing) => {
    setFacing(which);
    if (cam.running || cam.pending) {
      cam.stop();
      if (consent) void cam.start(which, faceLandmarker);
    }
  };

  useFrameLoop(cam, 10, async (v, now) => {
    const lm = await faceLandmarker();
    const res = lm.detectForVideo(v, videoTs());
    const list = (res.faceBlendshapes ?? []).map((b, i) => {
      const lms = res.faceLandmarks[i];
      const cx = lms.reduce((s, p) => s + p.x, 0) / lms.length;
      const x = facing === 'user' ? 1 - cx : cx;
      if (i === 0) { jaw.current = [...jaw.current.slice(-14), get(b.categories, 'jawOpen')]; }
      return { expr: classifyExpression(b.categories, i === 0 ? jaw.current : []), side: x < 0.38 ? 'left' : x > 0.62 ? 'right' : 'ahead' };
    });
    setFaces(list);
    const main = list[0]?.expr ?? 'neutral';
    const s = stable.current;
    if (main !== s.expr) { s.expr = main; s.since = now; }
    else if (now - s.since > 600 && s.cued !== main) {
      s.cued = main;
      const c = CUES[main];
      if (main !== 'neutral') {
        if (cue !== 'vibration' && c.freq) tone(0, { freq: c.freq, ms: 90, volume: 0.08 });
        if (cue !== 'tone') vibrate(c.vib);
        if (speakChanges) announce(`${c.text}${list[0] ? `, ${list[0].side}` : ''}`);
      }
    }
  });

  useVoiceActions('Faces', [
    { say: ['i understand', 'continue', 'i agree'], run: () => { localStorage.setItem('guide.social.consent', 'yes'); setConsent(true); } },
    { say: ['start', 'start camera'], run: () => void start() },
    { say: ['stop camera'], run: cam.stop },
    { say: ['front camera'], run: () => switchCamera('user') },
    { say: ['back camera'], run: () => switchCamera('environment') },
    { say: ['speak expressions', 'speak changes'], run: () => setSpeakChanges(true) },
    { say: ['quiet expressions'], run: () => setSpeakChanges(false) }
  ]);

  if (!consent) {
    return (
      <Screen title="Faces" subtitle="Expressions and people you know" tone="visual" icon="smile">
        <Card>
          <h2 className="card-title">Before you start</h2>
          <ul className="bullets">
            <li>This is opt-in. The camera looks for faces only while this screen is open.</li>
            <li>Known people is optional. It stores a name and a face template in this browser only after consent.</li>
            <li>Cues describe visible movements such as a smile. Feelings remain private.</li>
            <li>Tell people nearby that you use an assistive camera.</li>
          </ul>
          <Button kind="primary" big onClick={() => { localStorage.setItem('guide.social.consent', 'yes'); setConsent(true); }}>I understand, continue</Button>
        </Card>
      </Screen>
    );
  }

  return (
    <Screen title="Faces" subtitle="Expressions and people you know" tone="visual" icon="smile">
      <Card className="camera-card">
        <div className="camera">
          <video ref={cam.videoRef} playsInline muted aria-hidden className={facing === 'user' ? 'mirror' : ''} />
          {!cam.running && <div className="camera-idle"><p role="status">{cam.pending || 'Point at the person you are talking with.'}</p></div>}
        </div>
        <Big>{cam.running ? (faces.length ? faces.map((f) => `${CUES[f.expr].text} (${f.side})`).join(' · ') : 'No face in view') : cam.pending || 'Off'}</Big>
      </Card>
      {cam.error && <div role="alert"><Note kind="warn">{cam.error}</Note></div>}
      {cam.running || cam.pending
        ? <Button kind="danger" big icon="stop" onClick={cam.stop}>{cam.running ? 'Stop' : 'Cancel'}</Button>
        : <Button kind="primary" big icon="smile" onClick={() => void start()}>Start</Button>}
      <More title="Camera and cues">
        <div className="row-wrap"><span className="row-label">Cue</span>
          <Segmented label="Cue type" value={cue} onChange={setCue} options={[{ value: 'vibration', label: 'Vibration' }, { value: 'tone', label: 'Quiet tone' }, { value: 'both', label: 'Both' }]} />
        </div>
        <div className="row-wrap"><span className="row-label">Camera</span>
          <Segmented label="Camera" value={facing} onChange={switchCamera} options={[{ value: 'environment', label: 'Back' }, { value: 'user', label: 'Front' }]} />
        </div>
        <Toggle label="Also speak changes" hint="Off by default, so conversations stay private" checked={speakChanges} onChange={setSpeakChanges} />
        <p className="muted small">Patterns: smile = two short taps · surprise = one tap · frown = one long buzz · talking = quick flutter.</p>
      </More>
      <KnownPeople video={cam.videoRef} running={cam.running} />
    </Screen>
  );
}
