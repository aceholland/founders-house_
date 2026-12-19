import { useRef, useState } from 'react';
import { announce } from '../../core/feedback';
import { useCamera, useFrameLoop } from '../../core/camera';
import { hasContact, messageContact } from '../../core/contact';
import { objectDetector, videoTs } from '../../core/models';
import { navigate } from '../../core/nav';
import { useProfile } from '../../core/profile';
import { requestMotionPermission, useTilt } from '../../core/sensors';
import { Big, Button, Card, Note, Screen, Segmented } from '../../ui/kit';
import { Box, defaultFocal, describeObservation, nameOf, Observation, observe, pitchFromBeta } from '../guide/estimate';
import { remember } from './memory';
import { useVoiceActions } from '../../core/voice';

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
  const tilt = useTilt(cam.running);
  const [mode, setMode] = useState<'clock' | 'sides'>('clock');
  const [text, setText] = useState('');
  const [live, setLive] = useState<Observation[]>([]);
  const describeOnFrame = useRef(false);
  const latest = useRef<Observation[]>([]);

  const start = async () => {
    if (cam.pending || cam.running) return;
    void requestMotionPermission();
    setText('');
    setLive([]);
    latest.current = [];
    describeOnFrame.current = true;
    await cam.start('environment', objectDetector);
  };

  useFrameLoop(cam, 6, async (v) => {
    const det = await objectDetector();
    const res = det.detectForVideo(v, videoTs());
    const W = v.videoWidth, H = v.videoHeight;
    const model = { width: W, height: H, focal: defaultFocal(W, H, p.focalScale), pitchDownRad: pitchFromBeta(tilt.current), cameraHeight: p.cameraHeightCm / 100 };
    const obs = (res.detections ?? []).map((d) => observe({
      label: d.categories[0]?.categoryName ?? 'object', score: d.categories[0]?.score ?? 0,
      x: d.boundingBox!.originX, y: d.boundingBox!.originY, w: d.boundingBox!.width, h: d.boundingBox!.height
    } as Box, model, 0.9));
    latest.current = obs;
    setLive(obs);
    if (describeOnFrame.current) describe();
  });

  const describe = () => {
    describeOnFrame.current = false;
    const t = summarize(latest.current, mode === 'clock');
    setText(t);
    announce(t);
  };

  const save = () => {
    const objects = Array.from(new Set(latest.current.map((o) => nameOf(o.label))));
    const place = prompt('Name this place, such as the kitchen or your desk.');
    if (place === null) return;
    const note = prompt('What should I remember? For example, keys on the shelf by the door.');
    if (note === null) return;
    if (!note.trim() && !objects.length) return;
    remember(place.trim(), note.trim() || `Seen: ${objects.join(', ')}`, objects);
    setText('Saved in memory.');
    announce('Saved. Ask "where did I leave…" any time.');
  };

  useVoiceActions('Describe', [
    { say: ['open camera', 'start', 'camera'], run: () => void start() },
    { say: ['describe', 'describe now', 'what do you see', "what's around", 'what is around', 'क्या दिख रहा है'], run: () => { if (cam.running) describe(); else void start(); } },
    { say: ['stop camera', 'close camera'], run: cam.stop },
    { say: ['clock directions'], run: () => setMode('clock') },
    { say: ['left and right', 'sides'], run: () => setMode('sides') },
    { say: ['remember this', 'save this place'], run: (rest) => { const objects = Array.from(new Set(latest.current.map((o) => nameOf(o.label)))); remember('', rest || `Seen: ${objects.join(', ')}`, objects); announce('Saved.'); } },
    { say: ['ask my contact', 'send to contact'], run: () => { if (hasContact()) void messageContact(text ? `Scene: ${text}` : undefined); } }
  ]);

  return (
    <Screen title="Describe" subtitle="What is around me" tone="visual" icon="camera">
      <Card className="camera-card">
        <div className="camera">
          <video ref={cam.videoRef} playsInline muted aria-hidden />
          {!cam.running && <div className="camera-idle"><p role="status">{cam.pending || 'Point at what you want described.'}</p></div>}
        </div>
        {cam.running && <p className="muted small center">{live.length ? `${live.length} thing${live.length === 1 ? '' : 's'} in view` : 'Looking…'}</p>}
      </Card>

      {cam.error && <div role="alert"><Note kind="warn">{cam.error}</Note></div>}
      <div className="button-row">
        {!cam.running && !cam.pending && <Button kind="primary" big icon="camera" onClick={start}>Open camera and describe</Button>}
        {cam.running && <Button kind="primary" big icon="sound" onClick={describe}>Describe now</Button>}
        {(cam.pending || cam.running) && <Button kind="danger" big icon="stop" onClick={cam.stop}>{cam.running ? 'Stop camera' : 'Cancel'}</Button>}
      </div>

      {text && <Card><Big>{text}</Big></Card>}

      <Card>
        <div className="row-wrap">
          <span className="row-label">Directions as</span>
          <Segmented label="Direction style" value={mode} onChange={setMode} options={[{ value: 'clock', label: "Clock (2 o'clock)" }, { value: 'sides', label: 'Left / right' }]} />
        </div>
        <div className="button-row">
          <Button icon="memory" onClick={save} disabled={!cam.running}>Remember this</Button>
          <Button icon="phone" onClick={() => (hasContact() ? messageContact(text ? `Scene: ${text}` : undefined) : navigate('/settings?section=contact'))}>
            {hasContact() ? `Ask ${p.contactName || 'my contact'}` : 'Add a contact'}
          </Button>
        </div>
      </Card>

      <Note>Recognises about 80 everyday object types on the device. It cannot read medicine labels or money reliably: use Read, or ask your trusted contact for anything medical or financial.</Note>
    </Screen>
  );
}
