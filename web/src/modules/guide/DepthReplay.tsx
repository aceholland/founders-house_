import { useEffect, useRef, useState } from 'react';
import { useFrameLoop } from '../../core/camera';
import { onStopAll } from '../../core/feedback';
import { asset } from '../../core/models';
import { Button } from '../../ui/kit';
import { DepthSession } from './depth';
import { DepthGrid, GRID_SIZE } from './depthGeometry';
import { defaultFocal } from './estimate';

function paint(canvas: HTMLCanvasElement | null, grid: DepthGrid | null) {
  const ctx = canvas?.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, GRID_SIZE, GRID_SIZE);
  if (!grid) return;
  const sorted = grid.filter((v): v is number => v !== null && Number.isFinite(v)).sort((a,b) => a - b);
  const lo = sorted[Math.floor(.05 * sorted.length)], hi = sorted[Math.floor(.95 * sorted.length)];
  if (!(hi > lo)) return;
  grid.forEach((value, i) => {
    if (value === null || !Number.isFinite(value)) return;
    const fraction = Math.max(0, Math.min(1, (value - lo) / (hi - lo)));
    ctx.fillStyle = `rgb(${Math.round(30 + 225 * fraction)},${Math.round(35 + 180 * fraction)},${Math.round(55 + 70 * fraction)})`;
    ctx.fillRect(i % GRID_SIZE, Math.floor(i / GRID_SIZE), 1, 1);
  });
}

/** Offline diagnostic only. No geolocation, camera, speech or hazard publishing. */
export function DepthReplay() {
  const player = useRef<HTMLVideoElement>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  const local = useRef<string | null>(null);
  const depth = useRef(new DepthSession());
  const [playing, setPlaying] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [message, setMessage] = useState('');

  function release() {
    depth.current.reset();
    const video = player.current;
    if (video) { video.pause(); video.removeAttribute('src'); video.load(); }
    if (local.current) URL.revokeObjectURL(local.current);
    local.current = null;
  }
  function stop() {
    release(); setPlaying(false); setLoaded(false); setMessage('');
  }
  useEffect(() => {
    const off = onStopAll(stop);
    return () => { off(); release(); };
  }, []);

  function play(file?: File) {
    const video = player.current;
    if (!video) return;
    stop();
    if (file && !file.type.startsWith('video/')) { setMessage('Choose a local video.'); return; }
    local.current = file ? URL.createObjectURL(file) : null;
    video.src = local.current ?? asset('signs/school.mp4');
    setLoaded(true);
    setMessage('Loading test clip…');
    video.play().catch(e => { if (e.name !== 'AbortError') setMessage('Unable to play this clip. Try another video.'); });
  }
  useFrameLoop(playing, player, 10, (video, now) => {
    const width = video.videoWidth, height = video.videoHeight;
    const model = depth.current;
    const result = model.update({
      video, now, clearance: 1, wheels: false,
      // A video has no trusted camera height or tilt. Never infer a floor.
      camera: { width, height, focal: defaultFocal(width, height), cameraHeight: 0, pitchDownRad: null }
    }, false);
    paint(preview.current, model.grid);
    const ms = result.depth.ms;
    setMessage(`Depth frames ${model.count}${ms !== null ? ' · ' + ms + ' ms' : ''}. ${result.depth.status}`);
  });

  return <details className="more" onToggle={e => { if (!e.currentTarget.open) stop(); }}>
    <summary>Depth test with a recording</summary>
    <div className="more-body">
      <p>Stay seated. Play the sample or a local clip to check the offline model. This test gives no travel guidance. No sound, camera or location is used.</p>
      <div className="button-row">
        <Button onClick={() => play()}>Play sample</Button>
        {loaded && <Button kind="danger" onClick={stop}>Stop test</Button>}
      </div>
      <label className="field">Choose a local video
        <input type="file" accept="video/*" onChange={e => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (file) play(file);
        }} />
      </label>
      <video ref={player} hidden={!loaded} muted playsInline loop aria-label="Muted test recording"
        onPlaying={() => setPlaying(true)} onPause={() => setPlaying(false)}
        onError={() => { if (player.current?.getAttribute('src')) setMessage('Unable to decode the video.'); }}
        style={{ width: '100%', maxHeight: '28vh', borderRadius: 16 }} />
      {loaded && <>
        <p>{message}</p>
        <canvas ref={preview} width={GRID_SIZE} height={GRID_SIZE} aria-label="Relative depth of the square centre crop"
          style={{ width: 144, height: 144, borderRadius: 16, background: '#1e2337' }}/>
        <p className="muted small">Brighter areas appear closer in the centre crop. Colours are scaled per frame. They do not measure distance.</p>
      </>}
      {!loaded && message && <p role="status">{message}</p>}
    </div>
  </details>;
}
