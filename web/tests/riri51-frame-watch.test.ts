import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watchFrames } from '../src/modules/guide/useFrameWatch';
import { releaseResources } from '../src/core/resources';

describe('Riri 5.1 frame watchdog', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake:['performance','setInterval','clearInterval'] }); });
  afterEach(() => { releaseResources(); vi.unstubAllGlobals(); vi.useRealTimers(); });

  function camera() {
    let count = 1;
    const video = {
      currentTime:0, srcObject:{}, getVideoPlaybackQuality:() => ({ totalVideoFrames:count })
    } as unknown as HTMLVideoElement;
    const stalled = vi.fn();
    const watch = watchFrames(video,stalled);
    return { video, stalled, next:()=>count++, read:()=>watch.fresh(video,performance.now()), ...watch };
  }

  it('allows the model to load, skips stale callbacks and rejects repeated decoded frames', () => {
    const cam = camera();
    const started = performance.now();
    vi.advanceTimersByTime(6500);
    expect(cam.stalled).not.toHaveBeenCalled();
    expect(cam.fresh(cam.video,started)).toBe(false);
    expect(cam.read()).toBe(true);
    cam.video.currentTime = 1;
    expect(cam.read()).toBe(false);
    cam.next();
    expect(cam.read()).toBe(true);
  });
  it('stops once when processing freezes, including when the animation loop is blocked', () => {
    const cam = camera();
    cam.read();
    vi.advanceTimersByTime(3400);
    expect(cam.stalled).toHaveBeenCalledOnce();
    cam.next();
    expect(cam.read()).toBe(false);
    vi.advanceTimersByTime(5000);
    expect(cam.stalled).toHaveBeenCalledOnce();
  });
  it('bounds startup when the first frame never arrives', () => {
    const cam = camera();
    vi.advanceTimersByTime(15500);
    expect(cam.stalled).toHaveBeenCalledOnce();
    expect(cam.read()).toBe(false);
  });
  it('does not stop a replacement stream or resume after a tab was hidden', () => {
    const cam = camera();
    cam.read();
    cam.video.srcObject = {} as MediaStream;
    vi.advanceTimersByTime(5000);
    expect(cam.stalled).not.toHaveBeenCalled();
    expect(cam.read()).toBe(false);
    const suspended = camera();
    vi.stubGlobal('document',{hidden:true});
    vi.advanceTimersByTime(1000);
    vi.stubGlobal('document',{hidden:false});
    expect(suspended.read()).toBe(false);
    expect(suspended.stalled).not.toHaveBeenCalled();
  });
  it('honours Stop All and cancels presentation callbacks', () => {
    const cancel = vi.fn();
    const video = { srcObject:{}, requestVideoFrameCallback:()=>17, cancelVideoFrameCallback:cancel } as unknown as HTMLVideoElement;
    const stalled = vi.fn();
    const session = watchFrames(video,stalled);
    releaseResources();
    vi.advanceTimersByTime(20000);
    expect(cancel).toHaveBeenCalledWith(17);
    expect(session.fresh(video,performance.now())).toBe(false);
    expect(stalled).not.toHaveBeenCalled();
  });
});
