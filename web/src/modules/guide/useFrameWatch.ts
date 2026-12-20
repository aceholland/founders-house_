import { useEffect, useRef } from 'react';
import { ownResource } from '../../core/resources';

type FreshFrame = (video:HTMLVideoElement, now:number) => boolean;

// requestAnimationFrame can keep ticking with the same last camera image.
// Never count that image several times as evidence for motion or OCR.
export function watchFrames(video: HTMLVideoElement, onStall: () => void) {
  const owner = ownResource('frames');
  const stream = video.srcObject;
  const started = performance.now();
  let deadline = started + 15_000; // See also initializes the detector on its first frame.
  let last:number | undefined;
  let presented = 0;
  let request = 0;
  const hasFrameCallback = typeof video.requestVideoFrameCallback === 'function';
  if (owner.active && hasFrameCallback) {
    const next = () => {
      if (!owner.active) return;
      presented++;
      request = video.requestVideoFrameCallback(next);
    };
    request = video.requestVideoFrameCallback(next);
    owner.cleanup(() => video.cancelVideoFrameCallback(request));
  }

  const live = () => {
    if (!owner.active) return false;
    // Stop All releases this owner on hide, page exit or route change.
    // An old timer must never close a newly attached camera stream.
    if (!stream || video.srcObject !== stream || (typeof document !== 'undefined' && document.hidden)) {
      owner.release();
      return false;
    }
    if (performance.now() >= deadline) {
      owner.release();
      onStall();
      return false;
    }
    return true;
  };
  const timer = setInterval(live, 350);
  owner.cleanup(() => clearInterval(timer));
  const fresh: FreshFrame = (v, now) => {
    if (v !== video || now < started || !live() || performance.now() - now > 1000 || v.paused || v.ended) return false;
    // Prefer the decoded-frame count, even if the preview scrolls offscreen.
    // Media clocks can advance while a camera is frozen.
    const frames = v.getVideoPlaybackQuality?.().totalVideoFrames;
    const stamp = frames || (hasFrameCallback ? presented : v.currentTime);
    if ((hasFrameCallback && !stamp) || !Number.isFinite(stamp) || stamp === last) return false;
    last = stamp;
    deadline = performance.now() + 3000;
    return true;
  };
  return { fresh, release:owner.release };
}

export function useFrameWatch(active:boolean, video:React.RefObject<HTMLVideoElement | null>, onStall:()=>void): FreshFrame {
  const callback = useRef(onStall);
  callback.current = onStall;
  const watch = useRef<FreshFrame | null>(null);
  useEffect(() => {
    if (!active || !video.current) return;
    const session = watchFrames(video.current, () => callback.current());
    watch.current = session.fresh;
    return () => { watch.current = null; session.release(); };
  }, [active, video]);
  return (v,now) => watch.current?.(v,now) ?? false;
}
