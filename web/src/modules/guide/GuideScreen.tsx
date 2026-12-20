import { useEffect, useRef, useState } from 'react';
import { announce, feedback, FeedbackEvent, onStopAll, Priority, repeatLast, useCaption } from '../../core/feedback';
import { ownResource, ResourceOwner } from '../../core/resources';
import { observe } from '../../core/context5';
import { useCamera, useFrameLoop } from '../../core/camera';
import { useCameraRequest } from '../../core/cameraRequest';
import { objectDetector, videoTs } from '../../core/models';
import { aidFor, updateProfile, useProfile } from '../../core/profile';
import { requestMotionPermission, useGeolocation, useTilt } from '../../core/sensors';
import { Big, Button, Card, Field, More, Note, Pill, Screen, Slider, Toggle } from '../../ui/kit';
import { addPin, PIN_LABEL, PinKind, pinsNear } from '../routes/pins';
import { limitedVisibility, poorLight, reportWarning, usableFix } from './warnings';
import {
  Box, CameraModel, defaultFocal, describeObservation, metresText, Observation, OBSTACLE_WEIGHT, pitchFromBeta, sizeDistance
} from './estimate';
import { WalkVision } from './walkVision';
import { useFrameWatch } from './useFrameWatch';
import { sceneContext } from './attention';
import { depthAvailable, DepthStatus } from './depth';
import { DepthReplay } from './DepthReplay';
import { WorldModel } from './worldModel';
import { useYaw } from '../../core/orientation';
import { guidanceFix, useCameraHeading } from '../../core/heading';
import { setActiveRoute, routeGuidance, RouteCueGate, useActiveRoute } from '../routes/steer';
import { useVoiceActions } from '../../core/voice';
import { isRehearsal } from '../../core/rehearsal';

export function GuideScreen() {
  const practice=isRehearsal();
  const p = useProfile();
  const cam = useCamera('environment');
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(false);
  const [usePinsGps, setUsePinsGps] = useState(false);
  const tilt = useTilt(active&&!practice);
  const activeRoute = useActiveRoute();
  const route = practice ? null : activeRoute;
  const turnGate = useRef(new RouteCueGate());
  const geo = useGeolocation(!practice && active && (usePinsGps || !!route));
  const compass = useCameraHeading(active&&!practice);
  const [routeMessage, setRouteMessage] = useState('');
  const [basis, setBasis] = useState<'travel' | 'camera'>('camera');
  const [depth, setDepth] = useState<DepthStatus | null>(null);
  const [stats, setStats] = useState({ fps: 0, ms: 0, tilt: null as number | null });
  const { event: readout } = useCaption();
  const session = useRef<ResourceOwner | null>(null);
  const light = useRef<{ canvas: HTMLCanvasElement; at: number; low: boolean } | null>(null);
  const [draft, setDraft] = useState<{ kind: PinKind; lat: number; lon: number; at: number } | null>(null);
  const [calDistance, setCalDistance] = useState('2');
  const [calMsg, setCalMsg] = useState('');
  const overlay = useRef<HTMLCanvasElement>(null);
  const walk = useRef(new WalkVision());
  const referenceYaw = useRef<number | null>(null);
  const yaw = useYaw(active&&!practice);
  const radar = useRef<HTMLCanvasElement>(null);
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
    observe('vision','');
    feedback.clear('guide');
    feedback.clear('guide-pins');
    feedback.clear('steer');
    if(!isRehearsal())setActiveRoute(null);
    setRouteMessage('');
    setBasis('camera');
    setDepth(null);
    setUsePinsGps(false);
    setDraft(null);
    walk.current.reset();
    referenceYaw.current = null;
    lastObs.current = []; allObs.current = []; frameTimes.current = [];
    light.current = null;
  };

  const start = async () => {
    if (session.current?.active) return;
    const owner = ownResource('walk', { exclusive: true });
    if (!owner.active) return;
    session.current = owner;
    setLoading(true);
    if(!practice)await requestMotionPermission();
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

  useCameraRequest('/guide',()=>void start());
  useEffect(() => onStopAll(stop), []);
  useEffect(() => () => {
    walk.current.reset();
    session.current?.release(); observe('vision',''); feedback.clear('guide'); feedback.clear('guide-pins'); feedback.clear('steer');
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
    if (!route || !active) {
      turnGate.current.reset();
      setRouteMessage(''); feedback.clear('steer'); return;
    }
    const check = () => {
      const guide = turnGate.current.update(routeGuidance(geo.error ? null : geo.fix, route.points, compass(), Date.now(), route.entrance));
      setRouteMessage(guide.message);
      feedback.replace('steer', guide.event ? [guide.event] : []);
    };
    check();
    const timer = setInterval(check, 1000);
    return () => clearInterval(timer);
  }, [active, route, geo.error, geo.fix]);
  useEffect(() => { if (readout?.priority === Priority.DANGER) setDraft(null); }, [readout]);

  const summary = (): string => {
    const items = [...allObs.current].sort((a, b) => (a.metres ?? 99) - (b.metres ?? 99)).slice(0, 4);
    if (light.current?.low) return limitedVisibility.message;
    if (!items.length) return 'No current camera detection. The path is unverified.';
    return (basis === 'travel' ? 'Relative to travel. ' : 'Camera view. ') + items.map(o =>
      (o.score<.5?'Something '+o.direction:describeObservation(o,false))+(o.closing?', possibly approaching':'')).join('. ')+'.';
  };

  const freshFrame = useFrameWatch(active, cam.videoRef, () => {
    stop();
    announce('Camera stalled. Walk warnings stopped. Say start to try again.');
  });
  useFrameLoop(active, cam.videoRef, 12, async (v, now) => {
    const owner = session.current;
    const det = await objectDetector();
    if (!owner?.active || !v.srcObject || !freshFrame(v, now)) return;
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
    let res;
    try { res = det.detectForVideo(v, videoTs()); }
    catch {
      stop();
      announce('Walk warnings stopped. The obstacle model could not run.');
      return;
    }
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
    const result = walk.current.update({
      video: v, boxes, camera: camModel, clearance, sensitivity: p.sensitivity, wheels, limited:frame.low,
      yaw: yaw.current, compass: compass(), fix: geo.error || !(usePinsGps || route) ? null : geo.fix, now
    });
    const { observations, cues } = result;
    setBasis(result.basis);
    setDepth(result.depth);
    referenceYaw.current = result.referenceYaw;
    allObs.current = observations;
    lastObs.current = observations.filter(o => OBSTACLE_WEIGHT[o.label] !== undefined && o.metres !== null);
    // The feedback engine places a directional tone on each meaningful cue.
    // Do not start a second, repeating tone for a stationary hazard.
    feedback.replace('guide', cues);
    observe('vision',sceneContext(result.stable),{urgent:cues[0]?.priority===Priority.DANGER});
    const event = feedback.current;

    draw(overlay.current, v, observations, event);
    drawRadar(radar.current, walk.current.world, result.referenceYaw, now);
    frameTimes.current = [...frameTimes.current.filter((t) => now - t < 1000), now];
    setStats({ fps: frameTimes.current.length, ms: Math.round(ms), tilt: tilt.current });

  });

  const calibrationReport=(message:string)=>{setCalMsg(message);announce(message);};
  const calibrate = (value=calDistance) => {
    const d = Number(value);
    if(!Number.isFinite(d)||d<=.3||d>20)return calibrationReport('Use a measured distance in metres above 0.3 and up to 20.');
    const target = allObs.current.filter(o => (o.label==='person'||o.label==='chair') && o.score>=.5)
      .sort((a,b)=>Math.abs(a.bearingRad)-Math.abs(b.bearingRad))[0];
    const v = cam.videoRef.current;
    if (!active || !target || !v?.srcObject || performance.now()-(frameTimes.current[frameTimes.current.length-1]??-Infinity)>1200) {
      return calibrationReport('Point the camera at a person or chair that is fully in view, then try again.');
    }
    const camModel: CameraModel = { width: v.videoWidth, height: v.videoHeight, focal: defaultFocal(v.videoWidth, v.videoHeight, p.focalScale), pitchDownRad: null, cameraHeight: 1 };
    const s = sizeDistance(target.box, camModel);
    if (!s || s.clipped) return calibrationReport('The object is cut off at the edge of the picture. Check the framing.');
    const scale = p.focalScale * (d / s.metres);
    if(!Number.isFinite(scale)||scale<.5||scale>1.8)return calibrationReport('That distance does not fit the current view. Check the measurement and framing.');
    setCalDistance(String(d));
    updateProfile({ focalScale: scale });
    calibrationReport((practice?'Practice only. ':'')+`Calibrated on the ${target.label}. Size estimate changed from ${s.metres.toFixed(2)} to ${d.toFixed(2)} metres.`);
  };

  const report = (kind: PinKind) => {
    if(practice)return announce('Location reports are off in practice.');
    if (!active || !usePinsGps || geo.error || !guidanceFix(geo.fix)) { announce('Enable location and wait for an accurate fix.'); return; }
    if (feedback.current?.priority === Priority.DANGER) return;
    setDraft({ kind, lat: geo.fix.lat, lon: geo.fix.lon, at: geo.fix.at });
    announce(`Review the ${PIN_LABEL[kind].toLowerCase()} report.`);
  };

  useVoiceActions('Guide', [
    { say: ['start', 'start guide', 'start walk', 'शुरू करो'], run: () => { if (!active) void start(); } },
    { say: ['stop guide', 'stop camera', 'pause guide'], run: stop },
    { say: ["what's ahead", 'what is ahead', 'what is in front', 'what do you see', 'describe', 'आगे क्या है'], run: () => announce(active ? summary() : 'Say start first.') },
    { say: ["what's around me", 'what is around me', 'what is around', 'around me', 'आसपास क्या है'], run: () => announce(active ? (basis === 'travel' ? 'Relative to travel. ' : 'Camera view. ') + walk.current.world.describe(referenceYaw.current, performance.now()) : 'Say start first.') },
    { say: ['beep on', 'beacon on','directional beep on','directional beeps on'], run: () => updateProfile({ spatialTones: true }) },
    { say: ['beep off', 'beacon off','directional beep off','directional beeps off'], run: () => updateProfile({ spatialTones: false }) },
    { say: ['repeat warning','repeat the warning'], run: () => readout?repeatLast():announce('No current warning. Path unverified.') },
    { say: ['calibrate','calibrate at','calibrate distance'],acceptsRest:true,run:s=>{
      if(!s)return calibrate();
      const distance=s.replace(/\s*(?:metres?|meters?|m)$/,'').replace(/ point /,'.');
      const values:Record<string,number>={one:1,two:2,three:3,four:4,five:5};
      calibrate(String(values[distance]??distance));
    }},
    { say: ['use my location', 'hazards on'], run: () => {if(!practice)setUsePinsGps(true);} },
    { say: ['report kerb'], run: () => report('kerb') },
    { say: ['report step'], run: () => report('step') },
    { say: ['report obstacle'], run: () => report('obstacle') },
    { say: ['report blocked path', 'report blocked'], run: () => report('blocked') },
    { say: ['end route', 'cancel route'], run: () => { if(!practice)setActiveRoute(null); feedback.clear('steer'); } }
  ]);

  const pitchDeg = stats.tilt === null ? null : Math.round(90 - stats.tilt);

  return (
    <Screen title="Walk" subtitle={route ? 'Start to use the camera and GPS for this route.' : 'Obstacles, distance and an urgent STOP'} tone="visual" icon="eye">
      <Card className="camera-card">
        <div className="camera">
          <video ref={cam.videoRef} playsInline muted aria-hidden />
          <canvas ref={overlay} aria-hidden />
          {!active && <div className="camera-idle"><p>{loading ? 'Starting camera and model…' : 'Hold the phone upright at chest height, camera facing forward.'}</p></div>}
        {active && <div className="camera-status"><Pill kind="live">{practice?'Sample · camera off':'Live'}</Pill><Pill>{stats.fps} fps · {stats.ms} ms</Pill></div>}
          {active && <canvas ref={radar} className="radar" width={120} height={120} aria-hidden />}
        </div>
        <Big className={readout?.priority === Priority.DANGER ? 'danger' : readout ? 'warn' : ''}>
          {active ? (readout ? readout.message : light.current?.low ? limitedVisibility.message : 'No current warning. Path unverified.') : 'Walk is off'}
        </Big>
        {active && readout && <p className="muted small">
          {readout.key.startsWith('pin-') ? 'Local report · Position approximate' : readout.key.startsWith('steer-') ? 'Map · GPS estimate' :
           readout.key.startsWith('world-') ? 'Earlier camera observation · Position estimated' : 'Camera · Estimated detection'}
        </p>}
        {active && readout && <Button icon="repeat" onClick={repeatLast}>Repeat warning</Button>}
        {active && depth?.available && <p className="small muted">Depth · {depth.status} {depth.ms !== null && `${depth.ms} ms`}</p>}
        {route && (
          <div className="route-strip">
            <span><strong>Route:</strong> {route.name} · {routeMessage || geo.error || 'Waiting for GPS and compass…'}</span>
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
        <p className="muted small" role="status">{basis === 'travel' ? 'Directions relative to your estimated movement.' : 'Camera-relative directions. Keep the phone facing forward.'}</p>
        {!practice&&<Toggle label="Use my location" hint="Use movement direction with GPS and compass, and warn about nearby reports. An active route also uses GPS." checked={usePinsGps} onChange={setUsePinsGps} />}
        <Toggle label="Directional beep" hint="One tone when a hazard appears or gets significantly closer" checked={p.spatialTones} onChange={(v) => updateProfile({ spatialTones: v })} />
        <p className="muted small">Vibration for hazards uses long then short for left, short then long for right. Three long pulses mean STOP.</p>
        <Slider label="Warn me from" value={p.sensitivity} min={0} max={1} step={0.05} format={(v) => `${(2 + 2.5 * v).toFixed(1)} m`} onChange={(v) => updateProfile({ sensitivity: v })} />
      </Card>

      <More title="Reported hazards (shared map)">
        {usePinsGps && <p className="muted small">{geo.error ?? (geo.fix ? `Location accurate to ${Math.round(geo.fix.accuracy)} m` : 'Finding your location…')}</p>}
        {usePinsGps && (
          <div className="chips">
            {(['kerb', 'step', 'obstacle', 'blocked'] as PinKind[]).map((k) => <button key={k} className="chip" onClick={() => report(k)}>Report {PIN_LABEL[k].toLowerCase()} here</button>)}
          </div>
        )}
        {draft && <div className="suggest">
          <p>Save {PIN_LABEL[draft.kind].toLowerCase()} on this device?</p>
          <Button onClick={() => {
            if (!geo.error && guidanceFix(geo.fix) && Date.now() - draft.at < 30_000 && feedback.current?.priority !== Priority.DANGER) {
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
          <Button onClick={()=>calibrate()} disabled={!active}>Calibrate</Button>
        </div>
        {calMsg && <p className="muted small" role="status">{calMsg}</p>}
      </More>

      {!active && !loading && depthAvailable() && <DepthReplay />}

      <Note kind="warn">
        Camera and GPS estimates can be wrong. It can miss kerbs, drop-offs, glass and objects it does not know, and distances are estimates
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
