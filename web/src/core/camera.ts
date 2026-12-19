import { useCallback, useEffect, useRef, useState } from 'react';
import { onStopAll } from './feedback';

/*
 * Camera sessions are explicit: a module starts the camera, and leaving the screen or pressing
 * STOP releases it. Frames are processed in memory only and never stored.
 */

export type Facing = 'environment' | 'user';

export function useCamera(facing: Facing = 'environment') {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setRunning(false);
  }, []);

  const start = useCallback(async (which: Facing = facing) => {
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('This browser cannot open the camera. Use Chrome or Safari over https or localhost.');
      return false;
    }
    stop();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: which }, width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false
      });
      streamRef.current = stream;
      const v = videoRef.current;
      if (v) {
        v.srcObject = stream;
        v.muted = true;
        v.playsInline = true;
        await v.play().catch(() => undefined);
        if (v.readyState < 2) await new Promise<void>((res) => { v.onloadeddata = () => res(); setTimeout(res, 2000); });
      }
      setRunning(true);
      return true;
    } catch (e: any) {
      setError(e?.name === 'NotAllowedError' ? 'Camera permission was denied. Allow it in the browser settings and try again.'
        : `The camera could not start (${e?.name ?? e}).`);
      return false;
    }
  }, [facing, stop]);

  useEffect(() => onStopAll(stop), [stop]);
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
    let raf = 0;
    let busy = false;
    let last = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const v = video.current;
      const now = performance.now();
      if (!v || busy || v.readyState < 2 || v.videoWidth === 0 || now - last < 1000 / fps) return;
      last = now;
      busy = true;
      Promise.resolve(fnRef.current(v, now)).catch((e) => console.warn(e)).finally(() => { busy = false; });
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active, video, fps]);
}
