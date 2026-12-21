import { afterEach, describe, expect, it, vi } from 'vitest';
import { acquireCamera } from '../src/core/camera';
import { callContact, messageContact } from '../src/core/contact';
import { announce, feedback, Priority, stopAll } from '../src/core/feedback';
import { currentResources, ownResource, releaseResources } from '../src/core/resources';
import { watchLocation } from '../src/core/sensors';
import { listen, speak } from '../src/core/speech';
import { handleUtterance, startVoiceControl } from '../src/core/voice';

afterEach(() => {
  stopAll();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('R04 resource ownership', () => {
  it('runs cleanup once, survives a faulty owner and disposes late resources', () => {
    const clean = vi.fn();
    const owner = ownResource('microphone');
    owner.cleanup(clean);
    owner.cleanup(() => { throw Error('simulated failure'); });
    ownResource('location').cleanup(clean);
    stopAll();
    owner.release();
    expect(clean).toHaveBeenCalledTimes(2);
    owner.cleanup(clean);
    expect(clean).toHaveBeenCalledTimes(3);
    expect(currentResources()).toEqual([]);
  });
  it('keeps the pointer across a route, then releases it before rear camera startup', () => {
    const pointer = ownResource('pointer', { crossRoute: true });
    const location = ownResource('location');
    releaseResources('route');
    expect(pointer.active).toBe(true);
    expect(location.active).toBe(false);
    ownResource('camera', { exclusive: true });
    expect(pointer.active).toBe(false);
    expect(currentResources()).toEqual(['camera']);
    stopAll();
    expect(currentResources()).toEqual([]);
  });
  it('D04 discards a camera arriving after Stop and releases every track', async () => {
    const stopped = vi.fn();
    let grant!: (stream: unknown) => void;
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: () => new Promise(resolve => { grant = resolve; }) } });
    const operation = acquireCamera(ownResource('camera'), 'environment');
    stopAll();
    grant({ getTracks: () => [{ stop: stopped }, { stop: stopped }] });
    expect(await operation).toBeNull();
    expect(stopped).toHaveBeenCalledTimes(2);
    expect(currentResources()).toEqual([]);
  });
  it('D15 clears stale fixes and ignores queued GPS callbacks after cancellation', () => {
    let send!: (position: unknown) => void;
    const clearWatch = vi.fn();
    vi.stubGlobal('navigator', { geolocation: { clearWatch, watchPosition: (cb: typeof send) => { send = cb; return 91; } } });
    const fix = vi.fn();
    const end = watchLocation(fix, vi.fn());
    send({ coords: { latitude: 20, longitude: 77 }, timestamp: 1 });
    end();
    send({ coords: { latitude: 25, longitude: 78 }, timestamp: 2 });
    expect(clearWatch).toHaveBeenCalledExactlyOnceWith(91);
    expect(fix).toHaveBeenCalledTimes(2);
    expect(fix).toHaveBeenLastCalledWith(null);
    expect(currentResources()).toEqual([]);
  });
  it('D02 does not act on a queued voice result after Stop', () => {
    const abort = vi.fn();
    let recognizer: any;
    vi.stubGlobal('window', { SpeechRecognition: class {
      constructor() { recognizer = this; }
      abort = abort;
      start() {}
    } });
    vi.stubGlobal('location', { hash: '' });
    startVoiceControl();
    const delayedResult = recognizer.onresult;
    const delayedEnd = recognizer.onend;
    handleUtterance('please stop');
    delayedResult({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: 'start guide' } }] });
    delayedEnd();
    expect(abort).toHaveBeenCalledOnce();
    expect(location.hash).toBe('');
    expect(currentResources()).toEqual([]);
  });
  it('releases a failed microphone and excludes concurrent audio sessions', () => {
    const stopSound = vi.fn();
    ownResource('microphone', { exclusive: true }).cleanup(stopSound);
    vi.stubGlobal('window', { SpeechRecognition: class { start() { throw Error('device failure'); } } });
    const onError = vi.fn();
    expect(listen({ onText: vi.fn(), onError })).toBeNull();
    expect(stopSound).toHaveBeenCalledOnce();
    expect(onError).toHaveBeenCalledOnce();
    expect(currentResources()).toEqual([]);
  });
  it('D19 settles abandoned speech, cancels recognition retries and leaves no timers', async () => {
    vi.useFakeTimers();
    let recognizer: any;
    vi.stubGlobal('window', { SpeechRecognition: class { constructor() { recognizer = this; } start() {} } });
    vi.stubGlobal('SpeechSynthesisUtterance', class {});
    vi.stubGlobal('speechSynthesis', { speak: vi.fn(), cancel: vi.fn() });
    const pending = speak('Never resolves naturally.', { force: true });
    listen({ onText: vi.fn(), continuous: true });
    recognizer.onend();
    stopAll();
    await pending;
    expect(vi.getTimerCount()).toBe(0);
    expect(currentResources()).toEqual([]);
  });
  it('D20 stops both video and audio on Stop', () => {
    const pause = vi.fn();
    vi.stubGlobal('document', { querySelectorAll: () => [{ pause }, { pause }] });
    stopAll();
    expect(pause).toHaveBeenCalledTimes(2);
  });
  it('prepares contact drafts without requesting location or leaving the app', () => {
    const dispatchEvent = vi.fn();
    const getCurrentPosition = vi.fn();
    vi.stubGlobal('location', { href: 'unchanged' });
    vi.stubGlobal('window', { dispatchEvent });
    vi.stubGlobal('navigator', { geolocation: { getCurrentPosition } });
    callContact();
    messageContact('Test', 'whatsapp');
    expect(dispatchEvent).toHaveBeenCalledTimes(2);
    expect(location.href).toBe('unchanged');
    expect(getCurrentPosition).not.toHaveBeenCalled();
  });
});

describe('R06 single feedback winner', () => {
  it('D06 and D16 keep an independent map warning until withdrawn, and never synthesize a clear path', () => {
    const warning = { key: 'blocked', message: 'Reported barrier', risk: 1, priority: Priority.WARNING, haptic: 'near' } as const;
    feedback.replace('guide-pins', [warning]);
    feedback.replace('guide', []);
    expect(feedback.current).toEqual(warning);
    feedback.clear('guide-pins');
    expect(feedback.current).toBeNull();
  });
  it('D21 repeat speaks only the requested payload without interrupting it with an acknowledgement', () => {
    const played = vi.fn();
    vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(public text: string) {} });
    vi.stubGlobal('speechSynthesis', { speak: played, cancel: vi.fn() });
    announce('Test payload.');
    played.mockClear();
    handleUtterance('repeat');
    expect(played).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ text: 'Test payload.' }));
  });
});
