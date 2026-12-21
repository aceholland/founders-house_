import { useEffect, useRef, useState } from 'react';
import { announce, feedback, FeedbackEvent, onStopAll, Priority, repeatLast, useCaption } from '../../core/feedback';
import { ownResource, ResourceOwner } from '../../core/resources';
import { useCamera, useFrameLoop } from '../../core/camera';
import { objectDetector, videoTs } from '../../core/models';
import { aidFor, updateProfile, useProfile } from '../../core/profile';
import { requestMotionPermission, useGeolocation, useTilt } from '../../core/sensors';
import { Beacon } from '../../core/spatial';
import { Big, Button, Card, Field, More, Note, Pill, Screen, Slider, Toggle } from '../../ui/kit';
import { addPin, PIN_LABEL, PinKind, pinsNear } from '../routes/pins';
import { limitedVisibility, poorLight, reportWarning, usableFix } from './warnings';
import {
  Box, CameraModel, defaultFocal, describeObservation, KNOWN_HEIGHT, metresText, Observation, observe, OBSTACLE_WEIGHT, pitchFromBeta, sizeDistance
} from './estimate';
import { GuideRisk, Obstacle, riskScore, stopRangeFor } from './risk';
import { WorldModel } from './worldModel';
import { useYaw } from '../../core/orientation';
import { useHeading } from '../../core/heading';
import { setActiveRoute, steerCue, SteerCue, useActiveRoute } from '../routes/steer';
import { ClosingTracker } from './tracker';
import { useVoiceActions } from '../../core/voice';

export function GuideScreen() {
  const p = useProfile();
  const cam = useCamera('environment');
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(false);
  const [usePinsGps, setUsePinsGps] = useState(false);
  const tilt = useTilt(active);
  const route = useActiveRoute();
  const geo = useGeolocation(active && (usePinsGps || !!route));
  const heading = useHeading(active && !!route, geo.fix?.heading ?? null, geo.fix?.speed ?? null);
  const [steer, setSteer] = useState<SteerCue | null>(null);
  const lastSteer = useRef<{ word: string; at: number }>({ word: '', at: 0 });
  const [stats, setStats] = useState({ fps: 0, ms: 0, tilt: null as number | null });
  const { event: readout } = useCaption();
  const session = useRef<ResourceOwner | null>(null);
  const light = useRef<{ canvas: HTMLCanvasElement; at: number; low: boolean } | null>(null);
  const [draft, setDraft] = useState<{ kind: PinKind; lat: number; lon: number; at: number } | null>(null);
  const [calDistance, setCalDistance] = useState('2');
  const [calMsg, setCalMsg] = useState('');
  const overlay = useRef<HTMLCanvasElement>(null);
  const risk = useRef(new GuideRisk());
  const tracker = useRef(new ClosingTracker());
  const world = useRef(new WorldModel());
  const yaw = useYaw(active);
  const radar = useRef<HTMLCanvasElement>(null);
  const beacon = useRef(new Beacon());
  const lastObs = useRef<Observation[]>([]);
  const allObs = useRef<Observation[]>([]);
  const frameTimes = useRef<number[]>([]);

  const aid = aidFor(p);
  const wheels = !aid.stepsAllowed;
  const clearance = Math.max(aid.minWidthCm, p.widthCm) / 100 + 0.3;

  const stop = () => {
    session.current?.release();
    setLoading(false);
    setActive(false);
    cam.stop();
    beacon.current.stop();
    feedback.clear('guide');
    feedback.clear('guide-pins');
    feedback.clear('steer');
    setActiveRoute(null);
    setSteer(null);
    setUsePinsGps(false);
    setDraft(null);
    risk.current.reset();
    tracker.current.reset();
    world.current.reset();
    lastObs.current = []; allObs.current = []; frameTimes.current = [];
    light.current = null;
  };

  const start = async () => {
    if (session.current?.active) return;
    const owner = ownResource('walk', { exclusive: true });
    if (!owner.active) return;
    session.current = owner;
    setLoading(true);
    await requestMotionPermission();
    if (!owner.active) return;
    const ok = await cam.start('environment');
    if (!owner.active) return;
    if (ok) {
      try {
        await objectDetector();
        if (!owner.active) return;
        setActive(true);
        announce('Walk on. Silence does not guarantee a clear path. Keep using your mobility aid.');
      } catch {
        if (!owner.active) return;
        stop(); announce('The obstacle model could not load.');
      }
    } else owner.release();
    setLoading(false);
  };

  useEffect(() => onStopAll(stop), []);
  useEffect(() => () => {
    session.current?.release(); beacon.current.stop(); feedback.clear('guide'); feedback.clear('guide-pins'); feedback.clear('steer');
  }, []);
  useEffect(() => { if (active && !cam.running) stop(); }, [active, cam.running]);
  useEffect(() => {
    if (!usePinsGps || !active || geo.error || !usableFix(geo.fix)) {
      feedback.clear('guide-pins'); setDraft(null); return;
    }
    const fix = geo.fix;
    const check = () => {
      const near = usableFix(fix) ? pinsNear(fix, 30).find(x => wheels || x.pin.kind !== 'rough') : undefined;
      const event = near && reportWarning(near.pin, near.metres);
      feedback.replace('guide-pins', event ? [event] : []);
    };
    check();
    const tick = setInterval(check, 1000);
    return () => clearInterval(tick);
  }, [active, usePinsGps, geo.fix, geo.error, wheels]);
  useEffect(() => {
    if (!route || !active || geo.error || !usableFix(geo.fix)) {
      setSteer(null); feedback.clear('steer');
    }
  }, [active, route, geo.error, geo.fix]);
  useEffect(() => { if (readout?.priority === Priority.DANGER) setDraft(null); }, [readout]);

  const summary = (): string => {
    const items = [...allObs.current].sort((a, b) => (a.metres ?? 99) - (b.metres ?? 99)).slice(0, 4);
    if (light.current?.low) return limitedVisibility.message;
    if (!items.length) return 'No current camera detection. The path is unverified.';
    return items.map((o) => describeObservation(o, false)).join('. ') + '.';
  };

  useFrameLoop(active, cam.videoRef, 12, async (v, now) => {
    const owner = session.current;
    const det = await objectDetector();
    if (!owner?.active || !v.srcObject) return;
    if (!light.current) {
      const canvas = document.createElement('canvas');
      canvas.width = 16; canvas.height = 12;
      light.current = { canvas, at: -1000, low: false };
    }
    const frame = light.current;
    if (now - frame.at >= 750) {
      const ctx = frame.canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) { ctx.drawImage(v, 0, 0, 16, 12); frame.low = poorLight(ctx.getImageData(0, 0, 16, 12).data); }
      frame.at = now;
    }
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
    // Intelligent vision layer: remember objects in world directions, across fast head turns.
    world.current.update(observations.map((o) => ({ label: o.label, cameraBearingDeg: (o.bearingRad * 180) / Math.PI, metres: o.metres })), yaw.current.yaw, now);
    const obstacles = observations.filter((o) => OBSTACLE_WEIGHT[o.label] !== undefined && o.metres !== null);
    const ttcs = tracker.current.update(obstacles.map((o) => ({
      box: { label: o.label, left: o.box.x, top: o.box.y, right: o.box.x + o.box.w, bottom: o.box.y + o.box.h }, z: o.metres!
    })), now);
    const list: Obstacle[] = obstacles.map((o, i) => ({
      label: o.label, direction: o.direction, metres: o.metres!, inPath: o.inPath, ttc: ttcs[i], estimated: o.method === 'size', pan: o.pan
    }));
    const speed = geo.fix?.speed && geo.fix.speed > 0 ? geo.fix.speed : wheels ? 0.8 : 1.0;
    let event = risk.current.prioritize(list, p.sensitivity, stopRangeFor(speed, wheels));
    // Missing detections on one side cannot establish a safe crossing.
    // While the head or phone turns fast, frames are blurred and change quickly: keep quiet about
    // new ordinary objects and rely on the world memory, so a remembered danger keeps priority.
    if (yaw.current.turning && event && event.priority !== Priority.DANGER) event = null;
    const stopR = stopRangeFor(speed, wheels);
    const inViewRisk = risk.current.top ? riskScore(risk.current.top, stopR) : 0;
    const memory = world.current.memoryAlert(yaw.current.yaw, now, event ? inViewRisk : 0);
    feedback.replace('guide', [event, memory, frame.low ? limitedVisibility : null].filter(Boolean) as FeedbackEvent[]);

    // Route steering from the user's direction of travel (pure pursuit + audio beacon).
    const h = heading();
    if (route && usableFix(geo.fix) && !geo.error && h !== null) {
      const cue = steerCue(geo.fix, h, route.points);
      setSteer(cue);
      if (cue) {
        const changed = cue.word !== lastSteer.current.word;
        if (cue.word !== 'on course' && (changed || now - lastSteer.current.at > 6000)) {
          feedback.replace('steer', [{ key: `steer-${cue.word}`, priority: Priority.INFO, risk: 0.1, message: `${cue.word[0].toUpperCase()}${cue.word.slice(1)}${cue.remaining > 20 ? `, ${Math.round(cue.remaining / 10) * 10} metres to go` : ''}`, haptic: 'action', pan: Math.sin(cue.alphaDeg * Math.PI / 180) }]);
          lastSteer.current = { word: cue.word, at: now };
        } else if (cue.word === 'on course' && changed) { feedback.clear('steer'); lastSteer.current = { word: cue.word, at: now }; }
        if (cue.remaining < 8) { announce('Near the mapped destination. Check the entrance.'); setActiveRoute(null); feedback.clear('steer'); }
      }
    } else { setSteer(null); feedback.clear('steer'); }
    lastObs.current = obstacles;

    if (p.spatialTones && event && event.pan !== undefined && feedback.current === event) {
      beacon.current.set(event.pan, risk.current.top?.metres ?? 1, event.priority === Priority.DANGER);
    } else beacon.current.stop();

    draw(overlay.current, v, observations, feedback.current);
    drawRadar(radar.current, world.current, yaw.current.yaw, now);
    frameTimes.current = [...frameTimes.current.filter((t) => now - t < 1000), now];
    setStats({ fps: frameTimes.current.length, ms: Math.round(ms), tilt: tilt.current });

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
    if (!usePinsGps || !usableFix(geo.fix)) { announce('Enable location and wait for a recent fix.'); return; }
    if (feedback.current?.priority === Priority.DANGER) return;
    setDraft({ kind, lat: geo.fix.lat, lon: geo.fix.lon, at: geo.fix.at });
    announce(`Review the ${PIN_LABEL[kind].toLowerCase()} report.`);
  };

  useVoiceActions('Guide', [
    { say: ['start', 'start guide', 'start walk', 'शुरू करो'], run: () => { if (!active) void start(); } },
    { say: ['stop guide', 'stop camera', 'pause guide'], run: stop },
    { say: ["what's ahead", 'what is ahead', 'what is in front', 'what do you see', 'describe', 'आगे क्या है'], run: () => announce(active ? summary() : 'Say start first.') },
    { say: ["what's around me", 'what is around me', 'what is around', 'around me', 'आसपास क्या है'], run: () => announce(active ? world.current.describe(yaw.current.yaw, performance.now()) : 'Say start first.') },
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
    <Screen title="Walk" subtitle={route ? 'Start to use the camera and GPS for this route.' : 'Obstacles, distance and an urgent STOP'} tone="visual" icon="eye">
      <Card className="camera-card">
        <div className="camera">
          <video ref={cam.videoRef} playsInline muted aria-hidden />
          <canvas ref={overlay} aria-hidden />
          {!active && <div className="camera-idle"><p>{loading ? 'Starting camera and model…' : 'Hold the phone upright at chest height, camera facing forward.'}</p></div>}
          {active && <div className="camera-status"><Pill kind="live">Live</Pill><Pill>{stats.fps} fps · {stats.ms} ms</Pill></div>}
          {active && <canvas ref={radar} className="radar" width={120} height={120} aria-hidden />}
        </div>
        <Big className={readout?.priority === Priority.DANGER ? 'danger' : readout ? 'warn' : ''}>
          {active ? (readout ? readout.message : 'No current warning. Path unverified.') : 'Walk is off'}
        </Big>
        {active && readout && <p className="muted small">
          {readout.key.startsWith('pin-') ? 'Local report · Position approximate' : readout.key.startsWith('steer-') ? 'Map · GPS estimate' :
           readout.key.startsWith('world-') ? 'Earlier camera observation · Position estimated' : 'Camera · Estimated detection'}
        </p>}
        {active && readout && <Button icon="repeat" onClick={repeatLast}>Repeat warning</Button>}
        {route && (
          <div className="route-strip">
            <span><strong>Route:</strong> {route.name} · {steer ? `${steer.word}${Math.abs(steer.alphaDeg) >= 15 ? ` (${Math.round(Math.abs(steer.alphaDeg))}°)` : ''} · ${Math.round(steer.remaining)} m left` : geo.error ?? 'waiting for GPS and compass…'}</span>
            <button className="link-btn" onClick={() => { setActiveRoute(null); feedback.clear('steer'); }}>End route</button>
          </div>
        )}
      </Card>

      {cam.error && <Note kind="warn">{cam.error}</Note>}

      <div className="button-row">
        {active || loading
          ? <Button kind="danger" big icon="stop" onClick={stop}>Stop Walk</Button>
          : <Button kind="primary" big icon="eye" onClick={start}>Start Walk</Button>}
        <Button big icon="sound" onClick={() => readout && readout.priority >= Priority.WARNING ? repeatLast() : announce(summary())} disabled={!active}>What's ahead?</Button>
      </div>

      <Card>
        <Toggle label="Directional beep" hint="A beep from the hazard's side that speeds up as it gets closer" checked={p.spatialTones} onChange={(v) => updateProfile({ spatialTones: v })} />
        <Slider label="Warn me from" value={p.sensitivity} min={0} max={1} step={0.05} format={(v) => `${(2 + 2.5 * v).toFixed(1)} m`} onChange={(v) => updateProfile({ sensitivity: v })} />
      </Card>

      <More title="Reported hazards (shared map)">
        <Toggle label="Use my location" hint="Warns about kerbs, steps and blocked paths that others reported nearby" checked={usePinsGps} onChange={setUsePinsGps} />
        {usePinsGps && <p className="muted small">{geo.error ?? (geo.fix ? `Location accurate to ${Math.round(geo.fix.accuracy)} m` : 'Finding your location…')}</p>}
        {usePinsGps && (
          <div className="chips">
            {(['kerb', 'step', 'obstacle', 'blocked'] as PinKind[]).map((k) => <button key={k} className="chip" onClick={() => report(k)}>Report {PIN_LABEL[k].toLowerCase()} here</button>)}
          </div>
        )}
        {draft && <div className="suggest">
          <p>Save {PIN_LABEL[draft.kind].toLowerCase()} on this device?</p>
          <Button onClick={() => {
            if (Date.now() - draft.at < 30_000 && feedback.current?.priority !== Priority.DANGER) {
              addPin(draft.kind, draft, 'guide'); announce('Report saved on this device.');
            } else announce('Report expired. Check the location again.');
            setDraft(null);
          }}>Confirm</Button>
          <Button onClick={() => setDraft(null)}>Discard</Button>
        </div>}
      </More>

      <More title="Distance and camera">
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

/** Top-down memory radar: you at the centre facing up; filled = in view, ring = remembered. */
function drawRadar(c: HTMLCanvasElement | null, world: WorldModel, yaw: number | null, now: number) {
  if (!c) return;
  const ctx = c.getContext('2d')!;
  const W = c.width, R = W / 2 - 6;
  ctx.clearRect(0, 0, W, W);
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.beginPath(); ctx.arc(W / 2, W / 2, W / 2 - 2, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.25)';
  ctx.beginPath(); ctx.arc(W / 2, W / 2, R / 2, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.beginPath(); ctx.moveTo(W / 2, W / 2); ctx.arc(W / 2, W / 2, R, -Math.PI / 2 - 0.52, -Math.PI / 2 + 0.52); ctx.closePath(); ctx.fill();
  for (const t of world.ranked(yaw, now)) {
    const d = Math.min(1, (t.predictedMetres ?? 8) / 12) * R;
    const a = (t.relativeDeg * Math.PI) / 180 - Math.PI / 2;
    const x = W / 2 + Math.cos(a) * d, y = W / 2 + Math.sin(a) * d;
    ctx.strokeStyle = ctx.fillStyle = t.closing > 1 ? '#ff3b30' : t.inView ? '#ffd54a' : '#9fb4ff';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2);
    if (t.inView) ctx.fill(); else ctx.stroke();
  }
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.moveTo(W / 2, W / 2 - 7); ctx.lineTo(W / 2 - 5, W / 2 + 5); ctx.lineTo(W / 2 + 5, W / 2 + 5); ctx.closePath(); ctx.fill();
}
