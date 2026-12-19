import { afterEach, describe, expect, it, vi } from 'vitest';
import { CameraSession, watchFrames } from '../src/core/camera';

vi.mock('../src/core/feedback', () => ({ announce: vi.fn(), onStopAll: vi.fn() }));

function setup() {
  const track = Object.assign(new EventTarget(), { readyState: 'live', stop: vi.fn() });
  const stream = { getTracks: () => [track], getVideoTracks: () => [track] };
  const request = vi.fn().mockResolvedValue(stream);
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: request } });
  const preview = { srcObject: null, play: vi.fn().mockResolvedValue(undefined), videoWidth: 640,
    videoHeight: 480, readyState: 4, currentTime: 0 } as unknown as HTMLVideoElement;
  const publish = vi.fn();
  const session = new CameraSession(publish);
  return { session, publish, request, stream, track, preview };
}

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('camera start and stop', () => {
  it('stops a late permission grant after Stop', async () => {
    const { session, publish, track, preview } = setup();
    const result = session.start('user', () => preview);
    expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({ pending: expect.stringMatching(/access/i) }));
    session.stop();
    expect(await result).toBe(false);
    expect(track.stop).toHaveBeenCalledOnce();
    expect(preview.play).not.toHaveBeenCalled();
    expect(publish).toHaveBeenLastCalledWith({ running: false, pending: '', error: null });
  });

  it('surfaces permission denial and retries', async () => {
    const { session, publish, request, preview } = setup();
    request.mockRejectedValueOnce({ name: 'NotAllowedError' });
    expect(await session.start('environment', () => preview)).toBe(false);
    expect(publish.mock.lastCall![0].error).toMatch(/allow camera/i);
    expect(await session.start('environment', () => preview)).toBe(true);
    session.stop();
  });

  it('releases the camera when the model fails, then handles a disconnected camera', async () => {
    const { session, publish, track, preview } = setup();
    expect(await session.start('user', () => preview, async () => { throw new Error('model'); })).toBe(false);
    expect(publish.mock.lastCall![0].error).toMatch(/model/i);
    expect(track.stop).toHaveBeenCalledOnce();
    expect(preview.srcObject).toBeNull();
    expect(await session.start('user', () => preview)).toBe(true);
    track.dispatchEvent(new Event('ended'));
    expect(publish.mock.lastCall![0].error).toMatch(/disconnect/i);
    expect(preview.srcObject).toBeNull();
  });

  it('cannot restart a cancelled model load or steal a new session', async () => {
    const { session, preview, track, publish } = setup();
    let ready!: () => void;
    const prepare = new Promise<void>(resolve => { ready = resolve; });
    const started = session.start('user', () => preview, () => prepare);
    await vi.waitFor(() => expect(publish.mock.lastCall![0].pending).toContain('model'));
    const other = setup();
    expect(await other.session.start('environment', () => other.preview)).toBe(true);
    ready();
    expect(await started).toBe(false);
    expect(track.stop).toHaveBeenCalledOnce();
    expect(other.preview.srcObject).toBe(other.stream);
    other.session.stop();
  });

  it('stops on failed playback instead of claiming a live picture', async () => {
    const { session, preview, publish, track } = setup();
    vi.mocked(preview.play).mockRejectedValueOnce(new Error('blocked'));
    expect(await session.start('environment', () => preview)).toBe(false);
    expect(publish.mock.lastCall![0].running).toBe(false);
    expect(track.stop).toHaveBeenCalledOnce();
  });

  it('processes only fresh frames and reports a frozen feed', async () => {
    const { session, preview } = setup();
    expect(await session.start('environment', () => preview)).toBe(true);
    let next!: () => Promise<void>;
    vi.stubGlobal('requestAnimationFrame', (f: typeof next) => { next = f; return 1; });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    let now = 0;
    vi.stubGlobal('performance', { now: () => now });
    const frame = vi.fn(), fail = vi.fn();
    const stop = watchFrames(preview, 10, frame, fail);
    await next();
    now = 130;
    await next();
    expect(frame).toHaveBeenCalledOnce();
    now = 5500;
    await next();
    expect(fail).toHaveBeenCalledWith(expect.stringMatching(/frozen/i));
    stop();
    session.stop();
  });
});
