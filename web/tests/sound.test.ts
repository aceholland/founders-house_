import { afterEach, describe, expect, it, vi } from 'vitest';
import { goodExample, matchCustom, SoundAlerts } from '../src/modules/sound/alerts';
import { LocalMicrophone, measureInput, microphoneHelp, SoundWindow } from '../src/modules/sound/monitor';

describe('live microphone windows', () => {
  it('waits for 975 ms and keeps the most recent half-window between votes', () => {
    const mic = new SoundWindow(16_000);
    mic.push(new Float32Array(15_599).fill(1));
    expect(mic.take()).toBeNull();
    mic.push(Float32Array.of(2));
    const first = mic.take()!;
    expect(first.length).toBe(15_600);
    expect(first[15_599]).toBe(2);
    expect(mic.take()).toBeNull();
    mic.push(new Float32Array(7_800).fill(3));
    const next = mic.take()!;
    expect(next[0]).toBe(1);
    expect(next[7_799]).toBe(2);
    expect(next[7_800]).toBe(3);
    mic.clear();
    mic.push(new Float32Array(7_800));
    expect(mic.take()).toBeNull();
  });

  it('handles unaligned input blocks and reports a relative level for both signs', () => {
    const mic = new SoundWindow(48_000);
    for (let i = 1; i <= 10; i++) mic.push(new Float32Array(4800).fill(i));
    const samples = mic.take()!;
    expect(samples.length).toBe(46_800);
    expect(samples[3599]).toBe(1);
    expect(samples[3600]).toBe(2);
    expect(samples[samples.length - 1]).toBe(10);
    expect(measureInput(Float32Array.of(0)).percent).toBe(0);
    expect(measureInput(Float32Array.of(1, -1)).percent).toBe(100);
    expect(measureInput(Float32Array.of(-0.01)).percent).toBe(48);
  });

  it('does not confirm disconnected, repeated or different-mode votes', () => {
    const alerts = new SoundAlerts();
    const scores = { Siren: 0.82 };
    for (const t of [100, 100, 3_000]) expect(alerts.classify(scores, 0.5, t)).toEqual([]);
    expect(alerts.classify(scores, 0.5, 3500, 'road')).toEqual([]);
    expect(alerts.classify(scores, 0.5, 4000, 'road')[0].key).toBe('siren');
  });

  it('rejects speech, silence and one-example custom matches', () => {
    expect(goodExample({ Speech: 0.91, Music: 0.2 })).toBe(false);
    expect(goodExample({ Silence: 0.93 })).toBe(false);
    expect(goodExample({ Knock: 0.71 })).toBe(true);
    const learned = { id: 'a', name: 'Oven', examples: [[1, 0], [0.8, 0.6], [0, 1]] };
    expect(matchCustom([1, 0], [learned])).toBeNull();
  });
});

describe('microphone lifecycle', () => {
  afterEach(() => vi.unstubAllGlobals());

  function setup() {
    let permit!: (stream: MediaStream) => void;
    const pending = new Promise<MediaStream>(resolve => { permit = resolve; });
    const stop = vi.fn();
    const close = vi.fn(async () => undefined);
    const track = { stop };
    const stream = { getTracks: () => [track], getAudioTracks: () => [track] } as unknown as MediaStream;
    vi.stubGlobal('window', { isSecureContext: true, setTimeout, clearTimeout });
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: () => pending } });
    vi.stubGlobal('AudioContext', class {
      state = 'running';
      async resume() {}
      close = close;
    });
    return { permit: () => permit(stream), stop, close };
  }

  it('releases a late permission grant after cancellation without restarting', async () => {
    const test = setup();
    const mic = new LocalMicrophone();
    const ready = vi.fn(async () => {});
    const error = vi.fn();
    const running = mic.start(ready, vi.fn(), error);
    mic.stop();
    test.permit();
    await running;
    expect(test.stop).toHaveBeenCalledTimes(1);
    expect(test.close).toHaveBeenCalledTimes(1);
    expect(ready).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it('releases both microphone and audio context when the model fails to load', async () => {
    const test = setup();
    const mic = new LocalMicrophone();
    const error = vi.fn();
    const running = mic.start(async () => { throw new Error('missing model'); }, vi.fn(), error);
    test.permit();
    await running;
    expect(test.stop).toHaveBeenCalledTimes(1);
    expect(test.close).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('sound model'));
    expect(microphoneHelp({ name: 'NotAllowedError' })).toContain('permissions');
  });
});
