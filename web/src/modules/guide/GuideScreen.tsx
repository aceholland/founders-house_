import { useEffect, useRef, useState } from 'react';
import { announce, feedback, FeedbackEvent, Priority } from '../../core/feedback';
import { useCamera, useFrameLoop } from '../../core/camera';
import { objectDetector, videoTs } from '../../core/models';
import { useRoute } from '../../core/nav';
import { aidFor, updateProfile, useProfile } from '../../core/profile';
import { requestMotionPermission, useGeolocation, useTilt } from '../../core/sensors';
import { Beacon } from '../../core/spatial';
import { Big, Button, Card, Field, More, Note, Pill, Screen, Slider, Toggle } from '../../ui/kit';
import { addPin, PIN_LABEL, PinKind, pinsNear, isConfirmed } from '../routes/pins';
import {
  Box, CameraModel, defaultFocal, describeObservation, KNOWN_HEIGHT, metresText, Observation, observe, OBSTACLE_WEIGHT, pitchFromBeta, sizeDistance
} from './estimate';
import { clearerSide, GuideRisk, Obstacle, stopRangeFor } from './risk';
import { useHeading } from '../../core/heading';
import { tone } from '../../core/spatial';
import { vibrate } from '../../core/haptics';
import { setActiveRoute, steerCue, SteerCue, useActiveRoute } from '../routes/steer';
import { ClosingTracker } from './tracker';
import { useVoiceActions } from '../../core/voice';

export function GuideScreen() {
  const p = useProfile();
  const { params } = useRoute();
  const cam = useCamera('environment');
  const active = cam.running;
  const [usePinsGps, setUsePinsGps] = useState(false);
  const tilt = useTilt(active);
  const route = useActiveRoute();
  const geo = useGeolocation(active && (usePinsGps || !!route));
  const heading = useHeading(active && !!route, geo.fix?.heading ?? null, geo.fix?.speed ?? null);
  const [steer, setSteer] = useState<SteerCue | null>(null);
  const lastSteer = useRef<{ word: string; at: number }>({ word: '', at: 0 });
  const [stats, setStats] = useState({ fps: 0, ms: 0, tilt: null as number | null });
  const [readout, setReadout] = useState<FeedbackEvent | null>(null);
  const [answer, setAnswer] = useState('');
  const [calDistance, setCalDistance] = useState('2');
  const [calMsg, setCalMsg] = useState('');
  const overlay = useRef<HTMLCanvasElement>(null);
  const risk = useRef(new GuideRisk());
  const tracker = useRef(new ClosingTracker());
  const beacon = useRef(new Beacon());
  const lastObs = useRef<Observation[]>([]);
  const allObs = useRef<Observation[]>([]);
  const frameTimes = useRef<number[]>([]);
  const autoAnnounced = useRef(false);

  const aid = aidFor(p);
  const wheels = !aid.stepsAllowed;
  const clearance = Math.max(aid.minWidthCm, p.widthCm) / 100 + 0.3;

  const stop = cam.stop;
  useEffect(() => {
    if (!active) {
      setAnswer('');
      setReadout(null);
      setSteer(null);
      return;
    }
    return () => {
      beacon.current.stop();
      feedback.clear('guide');
      feedback.clear('guide-pins');
      feedback.clear('steer');
      risk.current.reset();
      tracker.current.reset();
      frameTimes.current = [];
      lastObs.current = [];
      allObs.current = [];
      autoAnnounced.current = false;
      const c = overlay.current;
      if (c) c.getContext('2d')?.clearRect(0, 0, c.width, c.height);
    };
  }, [active]);

  const start = async () => {
    if (cam.pending || active) return;
    void requestMotionPermission();
    if (await cam.start('environment', objectDetector)) announce('Guide on. Keep using your cane.');
  };

  useEffect(() => {
    if (params.get('auto') !== '1') return;
    const timer = setTimeout(() => {
      if (!location.hash.startsWith('#/guide?')) return;
      const clean = new URLSearchParams(params);
      clean.delete('auto');
      history.replaceState(null, '', '#/guide' + (clean.toString() ? '?' + clean : ''));
      void start();
    }, 0);
    return () => clearTimeout(timer);
  }, [params]); // eslint-disable-line

  const summary = (): string => {
    if (!frameTimes.current.length) return 'Looking for the first camera reading.';
    const items = [...allObs.current].sort((a, b) => (a.metres ?? 99) - (b.metres ?? 99)).slice(0, 4);
    if (!items.length) return 'No obstacles detected by the camera. Keep checking with your cane.';
    return items.map((o) => describeObservation(o, false)).join('. ') + '.';
  };

  const describe = () => {
    const text = active ? summary() : 'Start the guide first.';
    setAnswer(text);
    announce(text);
  };

  useFrameLoop(cam, 12, async (v, now) => {
    const det = await objectDetector();
    const t0 = performance.now();
    const res = det.detectForVideo(v, videoTs());
    const ms = performance.now() - t0;
    const W = v.videoWidth, H = v.videoHeight;
    const camModel: CameraModel = {
      width: W, height: H, focal: defaultFocal(W, H, p.focalScale),
      pitchDownRad: pitchFromBeta(tilt.current), cameraHeight: p.cameraHeightCm / 100
    };
    const boxes: Box[] = (res.detections ?? []).map((d) => ({
      label: d.categories[0]?.categoryName ?? 'object', score: d.categories[0]?.score ?? 0,
      x: d.boundingBox!.originX, y: d.boundingBox!.originY, w: d.boundingBox!.width, h: d.boundingBox!.height
    }));
    const observations = boxes.map((b) => observe(b, camModel, clearance));
    allObs.current = observations;
    const obstacles = observations.filter((o) => OBSTACLE_WEIGHT[o.label] !== undefined && o.metres !== null);
    const ttcs = tracker.current.update(obstacles.map((o) => ({
      box: { label: o.label, left: o.box.x, top: o.box.y, right: o.box.x + o.box.w, bottom: o.box.y + o.box.h }, z: o.metres!
    })), now);
    const list: Obstacle[] = obstacles.map((o, i) => ({
      label: o.label, direction: o.direction, metres: o.metres!, inPath: o.inPath, ttc: ttcs[i], estimated: o.method === 'size', pan: o.pan
    }));
    const speed = geo.fix?.speed && geo.fix.speed > 0 ? geo.fix.speed : wheels ? 0.8 : 1.0;
    let event = risk.current.prioritize(list, p.sensitivity, stopRangeFor(speed, wheels));
    // Suggest the clearer side when the hazard is straight ahead.
    const top = risk.current.top;
    if (event && event.priority !== Priority.DANGER && top && top.direction === 'ahead') {
      const unranged = observations.filter((o) => o.metres === null && OBSTACLE_WEIGHT[o.label] !== undefined).map((o) => o.direction);
      const side = clearerSide(list.filter((o) => o !== top), unranged, 2 + 2.5 * p.sensitivity, top.pan);
      if (side) event = { ...event, key: `${event.key}-${side}`, message: `${event.message}. Check your ${side}` };
    }
    feedback.replace('guide', event ? [event] : []);

    // Route steering from the user's direction of travel (pure pursuit + audio beacon).
    const h = heading();
    if (route && geo.fix && geo.fix.accuracy < 50 && h !== null) {
      const cue = steerCue(geo.fix, h, route.points);
      setSteer(cue);
      if (cue) {
        const changed = cue.word !== lastSteer.current.word;
        if (cue.word !== 'on course' && (changed || now - lastSteer.current.at > 6000)) {
          feedback.replace('steer', [{ key: `steer-${cue.word}`, priority: Priority.INFO, risk: 0.1, message: `${cue.word[0].toUpperCase()}${cue.word.slice(1)}${cue.remaining > 20 ? `, ${Math.round(cue.remaining / 10) * 10} metres to go` : ''}`, haptic: 'none' }]);
          if (p.vibration && feedback.current?.priority === Priority.INFO) vibrate(cue.alphaDeg < 0 ? [60, 90, 60] : [60, 90, 60, 90, 60]);
          lastSteer.current = { word: cue.word, at: now };
        } else if (cue.word === 'on course' && changed) { feedback.clear('steer'); lastSteer.current = { word: cue.word, at: now }; }
        // Beacon from the target's direction; higher pitch when facing the right way (Soundscape).
        if (p.spatialTones && !event && now % 1200 < 100) tone(Math.sin((cue.alphaDeg * Math.PI) / 180), { freq: Math.abs(cue.alphaDeg) < 15 ? 988 : 523, ms: 90, volume: 0.15 });
        if (cue.remaining < 8) { announce('You have arrived.'); setActiveRoute(null); feedback.clear('steer'); }
      }
    } else if (!route) setSteer(null);
    lastObs.current = obstacles;

    // Shared hazard map: pre-warn about reported kerbs, steps and blocked paths nearby.
    if (usePinsGps && geo.fix && geo.fix.accuracy < 40) {
      const near = pinsNear(geo.fix, 30).filter((x) => wheels || x.pin.kind !== 'rough');
      const n = near[0];
      if (n) {
        const band = Math.max(5, Math.round(n.metres / 5) * 5);
        feedback.replace('guide-pins', [{
          key: `pin-${n.pin.id}-${band}`, priority: Priority.WARNING, risk: 0.3,
          message: `${PIN_LABEL[n.pin.kind]} ${isConfirmed(n.pin) ? '' : 'reported '}ahead, about ${band} metres`, haptic: 'distant'
        }]);
      } else feedback.clear('guide-pins');
    }

    if (!usePinsGps || !geo.fix || geo.fix.accuracy >= 40) feedback.clear('guide-pins');
    if (!route || !geo.fix || geo.fix.accuracy >= 50 || h === null) feedback.clear('steer');
    if (p.spatialTones && event && event.pan !== undefined) {
      beacon.current.set(event.pan, risk.current.top?.metres ?? 1, event.priority === Priority.DANGER);
    } else beacon.current.stop();

    draw(overlay.current, v, observations, event);
    frameTimes.current = [...frameTimes.current.filter((t) => now - t < 1000), now];
    setStats({ fps: frameTimes.current.length, ms: Math.round(ms), tilt: tilt.current });
    setReadout(event);

    if (params.get('auto') === '1' && !autoAnnounced.current && frameTimes.current.length >= 6) {
      autoAnnounced.current = true;
      announce(summary());
    }
  });

  const calibrate = () => {
    const d = Number(calDistance);
    const target = [...allObs.current].filter((o) => KNOWN_HEIGHT[o.label]).sort((a, b) => b.box.h - a.box.h)[0];
    const v = cam.videoRef.current;
    if (!target || !v || !(d > 0.3)) { setCalMsg('Point the camera at a person or chair that is fully in view, then try again.'); return; }
    const camModel: CameraModel = { width: v.videoWidth, height: v.videoHeight, focal: defaultFocal(v.videoWidth, v.videoHeight, p.focalScale), pitchDownRad: null, cameraHeight: 1 };
    const s = sizeDistance(target.box, camModel);
    if (!s || s.clipped) { setCalMsg('The object is cut off at the edge of the picture. Step back a little.'); return; }
    const scale = Math.min(1.8, Math.max(0.5, p.focalScale * (d / s.metres)));
    updateProfile({ focalScale: scale });
    setCalMsg(`Calibrated on the ${target.label}: it was estimated at ${s.metres.toFixed(2)} m, now ${d.toFixed(2)} m.`);
  };

  const report = (kind: PinKind) => {
    if (!geo.fix) { announce('Waiting for your location before reporting.'); return; }
    addPin(kind, geo.fix, 'guide');
    announce(`${PIN_LABEL[kind]} reported here. Others can confirm it.`);
  };

  useVoiceActions('Guide', [
    { say: ['start', 'start guide', 'शुरू करो'], run: () => { if (!active) void start(); } },
    { say: ['stop guide', 'stop camera', 'pause guide'], run: stop },
    { say: ["what's ahead", 'what is ahead', 'what is in front', 'what do you see', 'describe', 'आगे क्या है'], run: describe },
    { say: ['beep on', 'beacon on'], run: () => updateProfile({ spatialTones: true }) },
    { say: ['beep off', 'beacon off'], run: () => updateProfile({ spatialTones: false }) },
    { say: ['use my location', 'hazards on'], run: () => setUsePinsGps(true) },
    { say: ['report kerb'], run: () => report('kerb') },
    { say: ['report step'], run: () => report('step') },
    { say: ['report obstacle'], run: () => report('obstacle') },
    { say: ['report blocked path', 'report blocked'], run: () => report('blocked') },
    { say: ['end route', 'cancel route'], run: () => { setActiveRoute(null); feedback.clear('steer'); } }
  ]);

  const pitchDeg = stats.tilt === null ? null : Math.round(90 - stats.tilt);

  return (
    <Screen title="Guide" subtitle="Obstacles, distance and an urgent STOP" tone="visual" icon="eye">
      <Card className="camera-card">
        <div className="camera">
          <video ref={cam.videoRef} playsInline muted aria-hidden />
          <canvas ref={overlay} aria-hidden />
          {!active && <div className="camera-idle"><p role="status">{cam.pending || 'Hold the phone upright at chest height, camera facing forward.'}</p></div>}
          {active && <div className="camera-status"><Pill kind="live">Live</Pill></div>}
        </div>
        <Big className={readout?.priority === Priority.DANGER ? 'danger' : readout ? 'warn' : ''}>
          {active ? (readout?.message || (frameTimes.current.length ? 'Scanning · No warning right now' : 'Analyzing the first frame…')) : cam.pending || 'Guide is off'}
        </Big>
        {route && (
          <div className="route-strip">
            <span><strong>Route:</strong> {route.name} · {steer ? `${steer.word}${Math.abs(steer.alphaDeg) >= 15 ? ` (${Math.round(Math.abs(steer.alphaDeg))}°)` : ''} · ${Math.round(steer.remaining)} m left` : geo.error ?? 'waiting for GPS and compass…'}</span>
            <button className="link-btn" onClick={() => { setActiveRoute(null); feedback.clear('steer'); }}>End route</button>
          </div>
        )}
      </Card>

      {cam.error && <div role="alert"><Note kind="warn">{cam.error}</Note></div>}

      <div className="button-row">
        {active || cam.pending
          ? <Button kind="danger" big icon="stop" onClick={stop}>{active ? 'Stop guide' : 'Cancel'}</Button>
          : <Button kind="primary" big icon="eye" onClick={start}>Start guide</Button>}
        {active && <Button big icon="sound" onClick={describe}>What's ahead?</Button>}
      </div>
      {answer && <p role="status">Last description · {answer}</p>}

      <More title="Warning preferences">
        <Toggle label="Directional beep" hint="A beep from the hazard's side that speeds up as it gets closer" checked={p.spatialTones} onChange={(v) => updateProfile({ spatialTones: v })} />
        <Slider label="Warn me from" value={p.sensitivity} min={0} max={1} step={0.05} format={(v) => `${(2 + 2.5 * v).toFixed(1)} m`} onChange={(v) => updateProfile({ sensitivity: v })} />
      </More>

      <More title="Reported hazards (shared map)">
        <Toggle label="Use my location" hint="Warns about kerbs, steps and blocked paths that others reported nearby" checked={usePinsGps} onChange={setUsePinsGps} />
        {usePinsGps && <p className="muted small">{geo.error ?? (geo.fix ? `Location accurate to ${Math.round(geo.fix.accuracy)} m` : 'Finding your location…')}</p>}
        {usePinsGps && (
          <div className="chips">
            {(['kerb', 'step', 'obstacle', 'blocked'] as PinKind[]).map((k) => <button key={k} className="chip" onClick={() => report(k)}>Report {PIN_LABEL[k].toLowerCase()} here</button>)}
          </div>
        )}
      </More>

      <More title="Distance and camera">
        {active && <p className="muted small">Camera analysis · {stats.fps} fps · {stats.ms} ms</p>}
        <p className="muted small">
          Distance comes from where an object meets the ground (using your phone height and tilt) and from its typical size.
          {pitchDeg !== null ? ` Current camera tilt: ${pitchDeg}° down.` : ' No tilt sensor reading, so only typical size is used.'}
        </p>
        <Slider label="Phone height" value={p.cameraHeightCm} min={60} max={170} step={5} format={(v) => `${v} cm`} onChange={(v) => updateProfile({ cameraHeightCm: v })} />
        <div className="cal-row">
          <Field label="Calibrate: measured distance to a person or chair (m)" value={calDistance} onChange={setCalDistance} inputMode="decimal" />
          <Button onClick={calibrate} disabled={!active}>Calibrate</Button>
        </div>
        {calMsg && <p className="muted small" role="status">{calMsg}</p>}
      </More>

      <Note kind="warn">
        Camera-only guidance. It can miss kerbs, drop-offs, glass and objects it does not know, and distances are estimates
        ({lastObs.current.length ? `nearest ${metresText(Math.min(...lastObs.current.map((o) => o.metres ?? 99)))}` : 'calibrate for best results'}).
        Always keep using your cane or guide dog.
      </Note>
    </Screen>
  );
}

function draw(canvas: HTMLCanvasElement | null, v: HTMLVideoElement, obs: Observation[], event: FeedbackEvent | null) {
  if (!canvas) return;
  if (canvas.width !== v.videoWidth) { canvas.width = v.videoWidth; canvas.height = v.videoHeight; }
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const lw = Math.max(2, canvas.width / 220);
  ctx.font = `600 ${Math.max(13, canvas.width / 34)}px system-ui, sans-serif`;
  for (const o of obs) {
    const obstacle = OBSTACLE_WEIGHT[o.label] !== undefined;
    const isTop = event && event.message.toLowerCase().includes(o.label.split(' ')[0]) && event.message.toLowerCase().includes(o.direction);
    const color = isTop ? (event!.priority === Priority.DANGER ? '#ff3b30' : '#ffb020') : obstacle ? 'rgba(255,255,255,0.9)' : 'rgba(255,255,255,0.5)';
    ctx.strokeStyle = color;
    ctx.lineWidth = isTop ? lw * 2 : lw;
    ctx.strokeRect(o.box.x, o.box.y, o.box.w, o.box.h);
    const text = `${o.label}${o.metres !== null ? ` ${o.metres.toFixed(1)} m` : ''}`;
    const tw = ctx.measureText(text).width + 12;
    const th = Math.max(18, canvas.width / 26);
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(o.box.x, Math.max(0, o.box.y - th), tw, th);
    ctx.fillStyle = color;
    ctx.fillText(text, o.box.x + 6, Math.max(th - 5, o.box.y - 5));
  }
}
