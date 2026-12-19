// Adapted from ccoreilly/vosk-browser (Apache-2.0). All audio stays in this
// tab and its local decoder worker. Discard stale recognitions after stop.
import type { Model, KaldiRecognizer } from 'vosk-browser';
import type { listen } from './speech';

let model: Promise<Model> | undefined;
async function openModel() {
  const scope = window as Window & { Vosk?: typeof import('vosk-browser') };
  if (!scope.Vosk) await new Promise<void>((resolve, reject) => {
    const runtime = document.createElement('script');
    runtime.src = './wasm/vosk-0.0.8-local.js';
    runtime.onload = () => resolve();
    runtime.onerror = () => reject(new Error('Offline decoder unavailable'));
    document.head.append(runtime);
  });
  const local = new scope.Vosk!.Model(new URL('./models/vosk-en-0.15.bin', location.href).href, -1);
  return new Promise<Model>((resolve, reject) => {
    let settled = false;
    const fail = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      local.terminate();
      reject(new Error('Offline speech model unavailable'));
    };
    const timeout = setTimeout(fail, 75000);
    local.on('error', fail);
    local.on('load', result => {
      if (result.event !== 'load' || !result.result) return fail();
      settled = true;
      clearTimeout(timeout);
      resolve(local);
    });
  });
}
function getModel() {
  if (!model) model = openModel().catch(error => { model = undefined; throw error; });
  return model;
}

export function listenEnglish(opts: Parameters<typeof listen>[0], speaking: () => boolean) {
  let finished = false;
  let context: AudioContext | undefined;
  let stream: MediaStream | undefined;
  let node: ScriptProcessorNode | undefined;
  let recognizer: KaldiRecognizer | undefined;
  let timer = 0;
  const stop = () => {
    if (finished) return;
    finished = true;
    window.clearTimeout(timer);
    document.removeEventListener('visibilitychange', onHide);
    stream?.getTracks().forEach(track => track.stop());
    if (node) { node.onaudioprocess = null; node.disconnect(); }
    if (context) void context.close().catch(() => undefined);
    recognizer?.remove();
    opts.onEnd?.();
  };
  const onHide = () => { if (document.hidden) stop(); };
  const fail = (note: string) => {
    if (finished) return;
    stop();
    opts.onError?.(note);
  };
  document.addEventListener('visibilitychange', onHide);
  const run = async () => {
    opts.onStatus?.('Preparing offline English speech…');
    timer = window.setTimeout(() => fail('Speech took too long to start. Check microphone permission and offline files.'), 90000);
    try {
      context = new AudioContext({ sampleRate: 16000 });
      const resume = context.resume();
      // A late permission grant must never leave the microphone on after Stop.
      const media = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      if (finished) { media.getTracks().forEach(t => t.stop()); return; }
      stream = media;
      media.getAudioTracks()[0]?.addEventListener('ended', () => fail('Microphone disconnected. Check access and retry.'));
      const [loaded] = await Promise.all([getModel(), resume]);
      if (finished) return;
      const decoder = recognizer = new loaded.KaldiRecognizer(context.sampleRate);
      const ignore = () => finished || (!!opts.background && speaking());
      decoder.on('result', m => {
        if (ignore() || m.event !== 'result') return;
        const text = m.result.text.trim();
        if (!text) return;
        opts.onText(text, true);
        if (!opts.continuous) stop();
      });
      decoder.on('partialresult', m => {
        if (!ignore() && m.event === 'partialresult' && m.result.partial) opts.onText(m.result.partial, false);
      });
      decoder.on('error', () => fail('Offline speech recognition stopped. Try again.'));
      const source = context.createMediaStreamSource(media);
      node = context.createScriptProcessor(4096, 1, 1);
      node.onaudioprocess = event => {
        if (finished) return;
        if (ignore()) event.inputBuffer.getChannelData(0).fill(0);
        decoder.acceptWaveform(event.inputBuffer);
      };
      source.connect(node);
      node.connect(context.destination);
      window.clearTimeout(timer);
      opts.onStatus?.('Listening');
      if (!opts.continuous) timer = window.setTimeout(() => fail('No clear request. Speak again or type a message.'), 16000);
    } catch (e) {
      fail(e instanceof DOMException && e.name === 'NotAllowedError'
        ? 'Allow microphone access in site settings, then try again.'
        : 'Could not start offline speech. Check your microphone and download offline files in Settings.');
    }
  };
  void run();
  return { stop };
}
