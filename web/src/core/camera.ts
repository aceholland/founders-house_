/*
 * Frame de-duplication and playback lifecycle adapted from the MediaPipe web
 * sample src/components/base-vision-task.ts (7a71c4e).
 * Copyright 2026 The MediaPipe Authors. Licensed under Apache-2.0.
 * https://www.apache.org/licenses/LICENSE-2.0
 * Changes include cancellable React sessions, one owner and stalled-frame detection.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { announce, onStopAll } from './feedback';

export type Facing = 'environment' | 'user';
interface State { running: boolean; pending: string; error: string | null }
const idle: State = { running: false, pending: '', error: null };
type Prepare = () => Promise<unknown>;
type Frame = (v: HTMLVideoElement, now: number) => void | Promise<void>;

function failureMessage(error: unknown, loadingModel: boolean) {
  if (loadingModel) return 'The camera model could not load. Check the offline files in Settings and try again.';
  switch ((error as Error)?.name) {
    case 'NotAllowedError':
    case 'SecurityError': return 'Camera blocked. Allow camera access for this site in browser settings and try again.';
    case 'NotFoundError': return 'No camera found. Connect a camera and try again.';
    case 'NotReadableError': return 'Camera busy. Close other camera apps and try again.';
    default: return 'No camera picture. Check camera access and try again.';
  }
}

let owner: CameraSession | null = null;

/** A request can resolve long after Stop, navigation, or a switch between cameras. */
export class CameraSession {
  private stream: MediaStream | null = null;
  private video: HTMLVideoElement | null = null;
  private timeout?: ReturnType<typeof setTimeout>;
  private generation = 0;
  private pending = false;
  constructor(private publish: (state: State) => void) {}

  stop = (error: string | null = null) => {
    this.generation++;
    this.pending = false;
    clearTimeout(this.timeout);
    if (owner === this) owner = null;
    if (this.video) this.video.srcObject = null;
    this.video = null;
    this.stream?.getTracks().forEach(t => t.stop());
    this.stream = null;
    this.publish({ ...idle, error });
    if (error) announce(error);
  };

  async start(facing: Facing, preview: () => HTMLVideoElement | null, prepare?: Prepare) {
    if (this.pending) return false;
    if (!navigator.mediaDevices?.getUserMedia) {
      this.stop('Camera access requires a secure page. Open this app over HTTPS or localhost.');
      return false;
    }
    if (owner && owner !== this) owner.stop('Camera switched to another tool.');
    this.stop();
    owner = this;
    this.pending = true;
    const generation = this.generation;
    const current = () => this.generation === generation;
    const wait = (pending: string, timeout: number, failure: string) => {
      clearTimeout(this.timeout);
      this.publish({ ...idle, pending });
      this.timeout = setTimeout(() => { if (current()) this.stop(failure); }, timeout);
    };
    let loadingModel = false;
    try {
      wait('Waiting for camera access…', 45_000, 'Camera request timed out. Allow camera access and try again.');
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false
      });
      if (!current()) { stream.getTracks().forEach(t => t.stop()); return false; }
      this.stream = stream;
      const track = stream.getVideoTracks()[0];
      if (!track || track.readyState === 'ended') throw new Error('Camera unavailable');
      track.addEventListener('ended', () => { if (current()) this.stop('Camera disconnected. Reconnect it and start again.'); }, { once: true });
      wait('Starting the camera…', 10_000, 'The camera is not sending pictures. Close other camera apps and try again.');
      // A kiosk workflow mounts its preview as the permission request starts.
      if (!preview()) await new Promise(requestAnimationFrame);
      if (!current()) return false;
      const video = preview();
      if (!video) throw new Error('Missing camera preview');
      this.video = video;
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;
      await video.play();
      while (current() && (video.readyState < 2 || !video.videoWidth || !video.videoHeight)) {
        await new Promise(requestAnimationFrame);
      }
      if (!current()) return false;
      if (prepare) {
        loadingModel = true;
        wait('Loading the camera model…', 60_000, 'Model loading timed out. Check offline files in Settings and try again.');
        await prepare();
        if (!current()) return false;
      }
      clearTimeout(this.timeout);
      this.pending = false;
      this.publish({ ...idle, running: true });
      return true;
    } catch (e) {
      if (current()) this.stop(failureMessage(e, loadingModel));
      return false;
    }
  }
}

export function useCamera(facing: Facing = 'environment') {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [state, setState] = useState(idle);
  const [session] = useState(() => new CameraSession(setState));
  const start = useCallback((which = facing, prepare?: Prepare) =>
    session.start(which, () => videoRef.current, prepare), [session, facing]);
  // Never pass a React click event through as an error message.
  const stop = useCallback(() => session.stop(), [session]);
  useEffect(() => onStopAll(stop), [stop]);
  useEffect(() => {
    window.addEventListener('pagehide', stop);
    return () => { window.removeEventListener('pagehide', stop); stop(); };
  }, [stop]);
  return { ...state, videoRef, start, stop, fail: session.stop };
}

export function grabFrame(video: HTMLVideoElement, maxSide = 1600): HTMLCanvasElement {
  if (!video.videoWidth || !video.videoHeight || video.readyState < 2) throw new Error('Wait for the camera picture and try again.');
  const scale = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight));
  const c = document.createElement('canvas');
  c.width = Math.round(video.videoWidth * scale);
  c.height = Math.round(video.videoHeight * scale);
  c.getContext('2d')!.drawImage(video, 0, 0, c.width, c.height);
  return c;
}

/** Run one inference per fresh frame, with no overlapping requests. */
export function watchFrames(video: HTMLVideoElement, fps: number, frame: Frame, fail: (message: string) => void) {
  let last = -Infinity, videoTime = -1, lastFresh = performance.now();
  let cancelled = false;
  const tick = async () => {
    if (cancelled || !video.srcObject) return;
    const now = performance.now();
    if (video.readyState >= 2 && video.videoWidth && video.currentTime !== videoTime && now - last >= 1000 / fps) {
      last = lastFresh = now;
      videoTime = video.currentTime;
      try { await frame(video, now); }
      catch {
        if (!cancelled) fail('Camera analysis stopped. Restart the camera to try again.');
        return;
      }
    } else if (now - lastFresh > 5000) {
      fail('Camera picture frozen. Restart the camera to try again.');
      return;
    }
    if (!cancelled) raf = requestAnimationFrame(tick);
  };
  let raf = requestAnimationFrame(tick);
  return () => { cancelled = true; cancelAnimationFrame(raf); };
}

export function useFrameLoop(cam: ReturnType<typeof useCamera>, fps: number, frame: Frame) {
  const fn = useRef(frame);
  fn.current = frame;
  const { running, videoRef, fail } = cam;
  useEffect(() => {
    if (running && videoRef.current) return watchFrames(videoRef.current, fps, (v, now) => fn.current(v, now), fail);
  }, [running, videoRef, fps, fail]);
}
