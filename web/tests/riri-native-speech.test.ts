import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({
  available: vi.fn(), requestPermissions: vi.fn(), start: vi.fn(), stop: vi.fn()
}));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true } }));
vi.mock('@capacitor-community/speech-recognition', () => ({ SpeechRecognition: native }));
vi.mock('@capacitor-community/text-to-speech', () => ({ TextToSpeech: { stop: vi.fn().mockResolvedValue(undefined) } }));

import { currentResources, releaseResources } from '../src/core/resources';
import { listen } from '../src/core/speech';

const flush = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };

describe('Android recognition ownership', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    native.available.mockResolvedValue({ available: true });
    native.requestPermissions.mockResolvedValue({ speechRecognition: 'granted' });
    native.stop.mockResolvedValue(undefined);
  });
  afterEach(() => {
    releaseResources();
    vi.useRealTimers();
    vi.resetAllMocks();
  });

  it('never opens the microphone after a late grant', async () => {
    let grant!: () => void;
    native.requestPermissions.mockImplementation(() => new Promise(resolve => {
      grant = () => resolve({ speechRecognition: 'granted' });
    }));
    const onText = vi.fn();
    const onEnd = vi.fn();
    const listener = listen({ onText, onEnd });
    await flush();
    listener!.stop();
    grant();
    await flush();
    expect(native.start).not.toHaveBeenCalled();
    expect(onText).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledOnce();
    expect(currentResources()).toEqual([]);
  });

  it('does not promote stale recognition to a new intent or restart on Stop', async () => {
    let reply!: () => void;
    native.start.mockImplementation(() => new Promise(resolve => {
      reply = () => resolve({ matches: ['open guide'] });
    }));
    const onText = vi.fn();
    listen({ onText, continuous: true });
    await flush();
    releaseResources();
    reply();
    await flush();
    vi.advanceTimersByTime(2000);
    expect(native.start).toHaveBeenCalledOnce();
    expect(native.stop).toHaveBeenCalledOnce();
    expect(onText).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('accepts only the final result of the current Android call', async () => {
    native.start.mockResolvedValue({ matches: ['read text'] });
    const onText = vi.fn();
    listen({ onText });
    await flush();
    expect(native.start).toHaveBeenCalledWith(expect.objectContaining({ partialResults: false, popup: false }));
    expect(onText).toHaveBeenCalledExactlyOnceWith('read text', true);
    expect(currentResources()).toEqual([]);
  });

  it('surfaces denial once with no retry loop', async () => {
    native.requestPermissions.mockResolvedValue({ speechRecognition: 'denied' });
    const onError = vi.fn();
    listen({ onText: vi.fn(), onError, continuous: true });
    await flush();
    vi.advanceTimersByTime(1000);
    expect(onError).toHaveBeenCalledExactlyOnceWith('Microphone permission was denied.');
    expect(native.start).not.toHaveBeenCalled();
    expect(currentResources()).toEqual([]);
  });
});
