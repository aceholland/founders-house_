import { useEffect, useRef, useState } from 'react';
import { announce, onStopAll } from '../../core/feedback';
import { ownResource, ResourceOwner } from '../../core/resources';
import { useCamera, useFrameLoop } from '../../core/camera';
import { hasContact, messageContact } from '../../core/contact';
import { objectDetector, videoTs } from '../../core/models';
import { navigate } from '../../core/nav';
import { useProfile } from '../../core/profile';
import { requestMotionPermission, useTilt } from '../../core/sensors';
import { Big, Button, Card, Field, Note, Screen, Segmented, Toggle } from '../../ui/kit';
import { Box, defaultFocal, describeObservation, nameOf, Observation, observe, pitchFromBeta } from '../guide/estimate';
import { remember, rememberObservation, setObservationMemory, useObservationMemory } from './memory';
import { useVoiceActions } from '../../core/voice';
import { useFrameWatch } from '../guide/useFrameWatch';
import { isRehearsal } from '../../core/rehearsal';

/*
 * Scene description (sections 2.2 and 9.2 V2). Real-time detector output becomes short,
 * distance-aware phrases ("chair, 2 o'clock, 1.5 metres") instead of a paragraph. A trusted
 * contact is one tap away for anything medical or financial.
 */

function summarize(obs: Observation[], clock: boolean): string {
  if (!obs.length) return 'I cannot recognise anything in view. Try pointing the camera more slowly, or ask your contact.';
  const counts = new Map<string, number>();
  obs.forEach((o) => counts.set(nameOf(o.label), (counts.get(nameOf(o.label)) ?? 0) + 1));
  const countText = [...counts.entries()].map(([k, n]) => (n > 1 ? `${n} ${k === 'person' ? 'people' : `${k}s`}` : `1 ${k}`)).join(', ');
  const nearest = [...obs].sort((a, b) => (a.metres ?? 99) - (b.metres ?? 99)).slice(0, 5).map((o) => describeObservation(o, clock));
  return `I see ${countText}. ${nearest.join('. ')}.`;
}

export function SceneScreen() {
  const p = useProfile();
  const cam = useCamera('environment');
  const practice=isRehearsal();
  const tilt = useTilt(cam.running&&!practice);
  const [mode, setMode] = useState<'clock' | 'sides'>('clock');
  const [text, setText] = useState('');
  const [live, setLive] = useState<Observation[]>([]);
  const [loading, setLoading] = useState(false);
  const automatic = useObservationMemory();
  const [draft, setDraft] = useState<string[] | null>(null);
  const [note, setNote] = useState('');
  const [place, setPlace] = useState('');
  const [status, setStatus] = useState('');
  const stable = useRef({labels: '', at: 0, checked: 0});
  const latest = useRef<Observation[]>([]);
  const scene = useRef<ResourceOwner | null>(null);
  const autoDescribe = useRef(false);
  function stopCamera(message='Camera stopped.'){
    scene.current?.release();cam.stop();setLoading(false);setLive([]);latest.current=[];
    autoDescribe.current=false;setText('');setStatus(message);announce(message);
  }

  useEffect(() => onStopAll(() => {
    scene.current?.release(); setText(''); setLoading(false); setLive([]); latest.current = [];
    setDraft(null); setNote(''); setPlace(''); setStatus(''); setObservationMemory(false);
  }), []);
  useEffect(() => () => scene.current?.release(), []);

  const start = async (describeAfter = false) => {
    if (loading||cam.running) return;
    const owner = ownResource('scene', { exclusive: true });
    scene.current = owner;
    autoDescribe.current = describeAfter;
    latest.current = []; setText(''); setLive([]); setStatus('');
    stable.current = {labels: '', at: 0, checked: 0};
    setLoading(true);
    if(!practice)await requestMotionPermission();
    if (!owner.active) return;
    if (await cam.start('environment')) {
      try { await objectDetector(); } catch {
        if (!owner.active) return;
        cam.stop(); owner.release(); announce('The recognition model could not load.');
      }
    } else owner.release();
    if (scene.current !== owner) return;
    setLoading(false);
  };

  const freshFrame=useFrameWatch(cam.running&&!loading,cam.videoRef,()=>stopCamera('Camera stalled. Open the camera again.'));
  useFrameLoop(cam.running && !loading, cam.videoRef, 6, async (v,now) => {
    const owner = scene.current;
    const det = await objectDetector();
    if (!owner?.active || !v.srcObject||!freshFrame(v,now)) return;
    let res;
    try{res=det.detectForVideo(v,videoTs());}
    catch{stopCamera('Recognition stopped. Open the camera again.');return;}
    const W = v.videoWidth, H = v.videoHeight;
    const model = { width: W, height: H, focal: defaultFocal(W, H, p.focalScale), pitchDownRad: pitchFromBeta(tilt.current), cameraHeight: p.cameraHeightCm / 100 };
    const obs = (res.detections ?? []).map((d) => observe({
      label: d.categories[0]?.categoryName ?? 'object', score: d.categories[0]?.score ?? 0,
      x: d.boundingBox!.originX, y: d.boundingBox!.originY, w: d.boundingBox!.width, h: d.boundingBox!.height
    } as Box, model, 0.9));
    latest.current = obs;
    setLive(obs);
    if (automatic && !draft) {
      // Require a sustained view and avoid writing or notifying on every frame.
      const names = [...new Set(obs.filter(o => o.score >= 0.65).map(o => nameOf(o.label)))].sort();
      const labels = names.join(',');
      const now = Date.now();
      if (stable.current.labels !== labels) stable.current = {labels, at: now, checked: 0};
      else if (labels && now - stable.current.at >= 1500 && now - stable.current.checked > 5000) {
        stable.current.checked = now;
        const result = rememberObservation(names);
        if (result.ok) setStatus(practice?'Saved for this practice session only.':'Saved a recent detection. Review or remove it in Remember.');
      }
    }
    if (autoDescribe.current) { autoDescribe.current = false; describe(); }
  });

  const describe = () => {
    const t = summarize(latest.current, mode === 'clock');
    setText(t);
    announce(t);
  };

  const beginSave = (comment = '') => {
    if(draft)return announce('Review the current observation first.');
    if (!cam.running) return announce('Open the camera first or use Remember to save a note.');
    const objects = [...new Set(latest.current.map(o => nameOf(o.label)).filter(name => name !== 'person'))];
    setDraft(objects); setNote(comment); setPlace(''); setStatus('');
    announce((objects.join(', ')||'No supported object detected.')+'. Say add note or set place followed by a description. Then say save memory or discard memory.');
  };
  const save = () => {
    if (!draft) return;
    const result = remember(place, note, draft);
    if (result.ok) { setDraft(null); setNote(''); setPlace(''); }
    setStatus(result.message);
    announce(result.message);
  };

  useVoiceActions('Describe', [
    { say: ['open camera','start camera', 'start', 'camera'], run: () => void start() },
    { say: ['stop camera'],run:()=>stopCamera() },
    { say: ['describe', 'describe now','describe the room', 'what do you see', "what's around","what's around me", 'what is around','what is around me', 'क्या दिख रहा है'], run: () => { if (cam.running) describe(); else void start(true); } },
    { say: ['clock directions','clock positions','use clock directions'], run: () => {setMode('clock');announce('Using clock positions.');} },
    { say: ['left and right','left right','left or right', 'sides'], run: () => {setMode('sides');announce('Using left and right.');} },
    { say: ['remember this', 'save this place'], run: beginSave },
    { say: ['add note','my note is','set note'], acceptsRest:true,run:value=>{
      if(!draft)return announce('Say remember this first.');
      setNote(value);announce('Note updated. Say save memory when ready.');
    } },
    { say: ['set place','set place to','name this place'], acceptsRest:true,run:value=>{
      if(!draft)return announce('Say remember this first.');
      setPlace(value);announce('Place updated. Say save memory when ready.');
    } },
    { say: ['discard memory','discard observation'], run:()=>{setDraft(null);setPlace('');setNote('');announce('Observation discarded.');} },
    { say: ['review saved memories','open saved memories'],run:()=>navigate('/memory') },
    { say: ['save memory'], run: save },
    { say: ['ask my contact', 'send to contact'], run: () => { if (!practice&&hasContact()) void messageContact(text ? `Scene: ${text}` : undefined); } }
  ]);

  return (
    <Screen title="Describe" subtitle="What is around me" tone="visual" icon="camera">
      <Card className="camera-card">
        <div className="camera">
          <video ref={cam.videoRef} playsInline muted aria-hidden />
          {!cam.running && <div className="camera-idle"><p>{loading ? 'Starting…' : 'Point the camera where you want to know more.'}</p></div>}
        </div>
        {cam.running && <p className="muted small center">{live.length ? `${live.length} thing${live.length === 1 ? '' : 's'} in view` : 'Looking…'}</p>}
      </Card>

      {cam.error && <Note kind="warn">{cam.error}</Note>}

      {!cam.running
        ? <Button kind="primary" big icon="camera" onClick={() => start()} disabled={loading}>{loading ? 'Starting…' : 'Open camera'}</Button>
        : <Button kind="primary" big icon="sound" onClick={describe}>Describe now</Button>}

      {text && <Card><Big>{text}</Big></Card>}
      {cam.running&&<Button onClick={()=>stopCamera()}>Stop camera</Button>}

      <Card>
        <div className="row-wrap">
          <span className="row-label">Directions as</span>
          <Segmented label="Direction style" value={mode} onChange={setMode} options={[{ value: 'clock', label: "Clock (2 o'clock)" }, { value: 'sides', label: 'Left / right' }]} />
        </div>
        <div className="button-row">
          <Button icon="memory" onClick={() => beginSave()} disabled={!cam.running || !!draft}>Remember this</Button>
          {!practice&&<Button icon="phone" onClick={() => (hasContact() ? messageContact(text ? `Scene: ${text}` : undefined) : navigate('/settings?section=contact'))}>
            {hasContact() ? `Draft for ${p.contactName || 'my contact'}` : 'Add a contact'}
          </Button>}
        </div>
      </Card>

      {draft && <Card>
        <h2 className="card-title">Review this observation</h2>
        <p>{draft.join(', ') || 'No supported object in this frame. You can still add a note.'}</p>
        <Field label="Your note" value={note} onChange={setNote} placeholder="Keys on the table" />
        <Field label="Place" value={place} onChange={setPlace} placeholder="Kitchen" />
        <div className="button-row">
          <Button kind="primary" onClick={save}>Save memory</Button>
          <Button onClick={() => { setDraft(null); setNote(''); setPlace(''); }}>Cancel</Button>
        </div>
      </Card>}
      <Card>
        <Toggle label="Remember recurring objects this session" checked={automatic}
          hint={practice?'Sample sightings disappear when you exit practice.':'Save up to 30 recent detections on this device. No photos, names or recordings. Stop all turns automatic saving off.'}
          onChange={value => { setObservationMemory(value); setStatus(''); }} />
        {status && <p role="status">{status}</p>}
        <Button icon="memory" onClick={() => navigate('/memory')}>Review saved memories</Button>
      </Card>
      <Note>Object labels are estimates. Use Read for printed text. Keep private and authentication screens out of view.</Note>
    </Screen>
  );
}
