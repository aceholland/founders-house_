import { useEffect, useRef, useState, type RefObject } from 'react';
import { grabFrame, useFrameLoop } from '../../core/camera';
import { faceLandmarker, videoTs } from '../../core/models';
import { ownResource, type ResourceOwner } from '../../core/resources';
import { onStopAll } from '../../core/feedback';
import { compareOnce } from './faceVault';
import { embedFace } from './faces';
import { classifyExpression } from './SocialScreen';

const off = { count: 0, status: 'Face detection off.', active: false };

/** Reuse the already-open stream for count, side and visible movement cues.
 * A separate deliberate action and per-scan permission are needed for matching. */
export function useLiveFaces(video: RefObject<HTMLVideoElement | null>, enabled: boolean) {
  const [view, setView] = useState(off);
  const run = useRef<ResourceOwner | null>(null);
  const scan = useRef<ResourceOwner | null>(null);
  const jaw = useRef<number[]>([]);

  useEffect(() => {
    setView(off);
    jaw.current = [];
    if (!enabled) return;
    const owner = run.current = ownResource('face detection', { exclusive: true });
    owner.cleanup(() => {
      scan.current?.release();
      setView(off);
    });
    const offStop = onStopAll(owner.release);
    return () => { offStop(); owner.release(); };
  }, [enabled, video]);

  useFrameLoop(enabled, video, 3, async v => {
    const owner = run.current;
    const source = v.srcObject;
    if (!source || !owner?.active || scan.current?.active) return;
    try {
      const lm = await faceLandmarker();
      if (!owner.active || v.srcObject !== source) return;
      const result = lm.detectForVideo(v, videoTs());
      const landmarks = result.faceLandmarks;
      const count = landmarks.length;
      const x = landmarks[0]?.[1]?.x ?? 0.5;
      const side = x < 0.38 ? 'left' : x > 0.62 ? 'right' : 'ahead';
      const shape = result.faceBlendshapes[0]?.categories ?? [];
      jaw.current = count === 1 ? [...jaw.current.slice(-11),shape.find(c=>c.categoryName==='jawOpen')?.score ?? 0] : [];
      const expression = classifyExpression(shape,jaw.current);
      const cue = { neutral:'', smiling:', smiling', frowning:', frowning', talking:', mouth moving', surprised:', raised eyebrows and open mouth' }[expression];
      const status = !count ? 'No face in view.' : count === 1 ? 'One face, ' + side + cue + '.' : count + ' faces in view.';
      setView(previous => previous.status === status ? previous : { count, status, active: true });
    } catch {
      if (owner.active) {
        owner.release();
        setView({ ...off, status: 'Face detection unavailable.' });
      }
    }
  });

  async function match(agreed = false): Promise<string> {
    const v = video.current;
    const source = v?.srcObject;
    if (!enabled || !v || !source || !run.current?.active) return 'Start face detection with permission first.';
    if (!agreed && !window.confirm('Has the person agreed to compare their face with enrolled people on this device now?')) {
      return 'Comparison cancelled.';
    }
    if (scan.current?.active) return 'A comparison is in progress.';
    const op = scan.current = ownResource('face check', { exclusive: true });
    const valid = () => op.active && v.srcObject === source && !!run.current?.active;
    try {
      if (!valid()) return '';
      const frame = grabFrame(v, 1280);
      op.cleanup(() => { frame.width = 0; });
      const result = await embedFace(frame);
      if (result.ok) op.cleanup(() => result.vector.fill(0));
      if (!valid()) return '';
      if (!result.ok) return result.reason;
      const text = await compareOnce(result.vector, true, true);
      return valid() ? text : '';
    } catch { return valid() ? 'Comparison unavailable.' : ''; }
    finally { op.release(); }
  }
  return { ...(enabled ? view : off), match };
}
