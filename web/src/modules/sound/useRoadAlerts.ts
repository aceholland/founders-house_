import {modelRate,modelFrames,resampleWindow} from './window';
import { useEffect, useState } from 'react';
import { SoundOutput } from './focus';
import { audioClassifier } from '../../core/models';
import { getProfile } from '../../core/profile';
import { currentResources, ownResource, type ResourceOwner } from '../../core/resources';
import { SoundAlerts } from './alerts';

export interface SoundFrame { scores: Record<string, number>; vec: number[]; rms: number }

/** A single, route-owned microphone stream for Sound and live vision.
 * Keep only the latest 975 ms and never publish a frame after Stop. */
export async function monitorSounds(input: ResourceOwner, onFrame: (frame: SoundFrame) => void, onError: (message:string) => void) {
  const fail = (message: string) => {
    if (!input.active) return;
    input.release();
    onError(message);
  };
  if (!input.active) return;
  if (!navigator.mediaDevices?.getUserMedia || location.protocol === 'file:') {
    fail('Microphone unavailable here. Use the Android app for live alerts.'); return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: {
      echoCancellation: false, noiseSuppression: false, autoGainControl: true
    } });
    input.cleanup(() => stream.getTracks().forEach(track => track.stop()));
    if (!input.active) return;
    for (const track of stream.getAudioTracks()) {
      const ended = () => fail('Microphone disconnected. Restart sound alerts.');
      track.addEventListener('ended', ended);
      input.cleanup(() => track.removeEventListener('ended', ended));
    }
    const ctx = new AudioContext();
    input.cleanup(() => { void ctx.close().catch(() => undefined); });
    if (ctx.state === 'suspended') await ctx.resume();
    if (!input.active) return;
    const source = ctx.createMediaStreamSource(stream);
    const proc = ctx.createScriptProcessor(4096, 1, 1);
    const ring = new Float32Array(Math.round(ctx.sampleRate * 0.975));
    const frame = new Float32Array(ring.length);
    const inputWindow = new Float32Array(modelFrames);
    let write = 0;
    let received = 0;
    let previous = 0;
    const mute = ctx.createGain();
    mute.gain.value = 0;
    input.cleanup(() => {
      proc.onaudioprocess = null; proc.disconnect(); source.disconnect(); mute.disconnect();
    });
    proc.onaudioprocess = e => {
      if (!input.active) return;
      const data = e.inputBuffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        ring[write] = data[i];
        write = (write + 1) % ring.length;
      }
      received += data.length;
    };
    source.connect(proc); proc.connect(mute); mute.connect(ctx.destination);
    const classifier = await audioClassifier();
    if (!input.active) return;
    let silentTicks = 0;
    const timer = window.setInterval(() => {
      if (!input.active) return;
      if (received < ring.length || received === previous) {
        if (++silentTicks >= 6) fail('No microphone input. Restart sound alerts.');
        return;
      }
      silentTicks = 0;
      previous = received;
      try {
        frame.set(ring.subarray(write)); frame.set(ring.subarray(0, write), ring.length - write);
        let sum = 0;
        for (const x of frame) sum += x*x;
        const scores: Record<string, number> = {};
        const vec = new Array<number>(521).fill(0);
        // Use one input rate for recording examples and matching them.
        const results = classifier.classify(resampleWindow(frame,inputWindow), modelRate);
        for (const result of results) for (const c of result.classifications[0]?.categories ?? []) {
          const name = c.categoryName ?? c.displayName ?? '';
          scores[name] = Math.max(scores[name] ?? 0, c.score);
          if (c.index >= 0 && c.index < vec.length) vec[c.index] = Math.max(vec[c.index], c.score);
        }
        if (input.active) onFrame({ scores, vec, rms: Math.sqrt(sum / frame.length) });
      } catch { fail('The sound model stopped. Restart sound alerts.'); }
    }, 480);
    input.cleanup(() => clearInterval(timer));
  } catch (error) {
    fail(error instanceof Error && error.name === 'NotAllowedError' ? 'Microphone permission was denied.' :
      'Sound alerts could not start. Check the microphone and try again.');
  }
}

export function useRoadAlerts(enabled: boolean): string {
  const [status, setStatus] = useState('Road alerts off');
  useEffect(() => {
    if (!enabled) { setStatus('Road alerts off'); return; }
    if (currentResources().includes('microphone') || getProfile().voiceControl) {
      setStatus('Microphone in use. Turn off voice control or captions first.');
      return;
    }
    const input = ownResource('microphone', {exclusive:true});
    const alerts = new SoundAlerts();
    const output = new SoundOutput('road-audio');
    input.cleanup(() => {
      alerts.reset();
      output.clear();
      setStatus('Road alerts off');
    });
    if (!input.active) return;
    setStatus('Starting road alerts…');
    void monitorSounds(input, ({scores}) => {
      const now=performance.now();
      const events = alerts.classify(scores, getProfile().sensitivity, now, 'road');
      setStatus(output.update(events,now)?.message ?? 'Listening for horns, sirens and alarms');
    }, setStatus).then(() => {
      if (input.active) setStatus('Listening for horns, sirens and alarms');
    });
    return input.release;
  }, [enabled]);
  return status;
}
