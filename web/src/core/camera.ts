import { useCallback, useEffect, useRef, useState } from 'react';
import { ownResource, type ResourceOwner } from './resources';
import { exampleInput, isRehearsal } from './rehearsal';

/*
 * Camera sessions are explicit: a module starts the camera, and leaving the screen or pressing
 * STOP releases it. Frames are processed in memory only and never stored.
 */

export type Facing = 'environment' | 'user';

/** Attach the stream to its owner before returning it to UI code. */
export async function acquireCamera(owner: ResourceOwner, which: Facing) {
  if (!owner.active) return null;
  const sample=exampleInput();
  if(sample){
    if(which!=='environment')throw new Error('Practice is rear view only.');
    const {openExample}=await import('../modules/tour/frames');
    if(!owner.active||sample!==exampleInput())return null;
    return openExample(owner,sample);
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: which }, width: { ideal: 640 }, height: { ideal: 480 } },
    audio: false
  });
  owner.cleanup(() => stream.getTracks().forEach(track => track.stop()));
  return owner.active ? stream : null;
}

export function useCamera(facing: Facing = 'environment') {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const ownerRef = useRef<ResourceOwner | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stop = useCallback(() => ownerRef.current?.release(), []);

  const start = useCallback(async (which: Facing = facing) => {
    stop();
    setError(null);
    if (!isRehearsal()&&!navigator.mediaDevices?.getUserMedia) {
      setError('Camera unavailable. Try a secure connection or the Android app.');
      return false;
    }
    const owner = ownResource('camera', { exclusive: true });
    ownerRef.current = owner;
    owner.cleanup(() => {
      if (ownerRef.current !== owner) return;
      ownerRef.current = null;
      setRunning(false);
    });
    try {
      const stream = await acquireCamera(owner, which);
      if (!stream || !owner.active) return false;
      const v = videoRef.current;
      if (!v) { owner.release(); return false; }
      stream.getTracks().forEach(track => track.addEventListener('ended', owner.release, { once: true }));
      v.srcObject = stream;
      v.muted = true;
      v.playsInline = true;
      owner.cleanup(() => { if (v.srcObject === stream) v.srcObject = null; });
      await v.play();
      if (!owner.active) return false;
      setRunning(true);
      return true;
    } catch (e: any) {
      if (!owner.active) return false;
      owner.release();
      setError(isRehearsal()?'Sample video unavailable. Exit the walkthrough to use your own camera.':e?.name === 'NotAllowedError' ? 'Camera permission was denied. Allow camera access in Settings to try again.'
        : 'The camera could not start. Please try again.');
      return false;
    }
  }, [facing, stop]);

  useEffect(() => stop, [stop]);
  return { videoRef, running, error, start, stop };
}

/** Grabs the current frame into a canvas (for OCR or a still description). */
export function grabFrame(video: HTMLVideoElement, maxSide = 1600): HTMLCanvasElement {
  const scale = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight));
  const c = document.createElement('canvas');
  c.width = Math.round(video.videoWidth * scale);
  c.height = Math.round(video.videoHeight * scale);
  c.getContext('2d')!.drawImage(video, 0, 0, c.width, c.height);
  return c;
}

/** Runs `fn` on video frames at no more than `fps`, skipping frames while the last one is busy. */
export function useFrameLoop(active: boolean, video: React.RefObject<HTMLVideoElement | null>, fps: number,
  fn: (v: HTMLVideoElement, now: number) => void | Promise<void>) {
  const fnRef = useRef(fn);
  fnRef.current = fn;
  useEffect(() => {
    if (!active) return;
    const owner = ownResource('frames');
    if (!owner.active) return;
    let raf = 0;
    let busy = false;
    let last = 0;
    const tick = () => {
      if (!owner.active) return;
      raf = requestAnimationFrame(tick);
      const v = video.current;
      const now = performance.now();
      if (!v || busy || v.readyState < 2 || v.videoWidth === 0 || now - last < 1000 / fps) return;
      last = now;
      busy = true;
      Promise.resolve(fnRef.current(v, now)).catch((e) => console.warn(e)).finally(() => { busy = false; });
    };
    raf = requestAnimationFrame(tick);
    owner.cleanup(() => cancelAnimationFrame(raf));
    return owner.release;
  }, [active, video, fps]);
}
