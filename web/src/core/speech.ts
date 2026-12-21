import { currentResources, ownResource, releaseResource, type ResourceOwner } from './resources';
import { Capacitor } from '@capacitor/core';
import { TextToSpeech } from '@capacitor-community/text-to-speech';
import { SpeechRecognition } from '@capacitor-community/speech-recognition';
import { getProfile } from './profile';

/*
 * Text to speech and speech to text.
 *  - In a browser: the Web Speech API (offline voices are used when installed).
 *  - In the Android app (Capacitor): Android's own TextToSpeech and SpeechRecognizer, because
 *    the Android WebView has no Web Speech API. Android TTS works offline with installed voices.
 */

export const isNative = Capacitor.isNativePlatform();

let voices: SpeechSynthesisVoice[] = [];
function refreshVoices() {
  if (typeof speechSynthesis === 'undefined') return;
  voices = speechSynthesis.getVoices();
}
if (!isNative && typeof speechSynthesis !== 'undefined') {
  refreshVoices();
  speechSynthesis.onvoiceschanged = refreshVoices;
}

function pickVoice(lang: string): SpeechSynthesisVoice | undefined {
  const exact = voices.filter((v) => v.lang.replace('_', '-') === lang);
  const local = exact.find((v) => v.localService) ?? exact[0];
  if (local) return local;
  const base = lang.split('-')[0];
  return voices.find((v) => v.lang.startsWith(base) && v.localService) ?? voices.find((v) => v.lang.startsWith(base));
}

export function canSpeak() { return isNative || typeof speechSynthesis !== 'undefined'; }

/* Native TTS speaks one utterance at a time, so queued sentences are chained here. */
let nativeQueue: Promise<void> = Promise.resolve();
let nativeGeneration = 0;

export function isSpeaking() { return currentResources().includes('speech'); }

/** Resolve immediately on interruption, even when the engine never calls onend. */
export function speak(text: string, opts: { interrupt?: boolean; lang?: string; force?: boolean } = {}): Promise<void> {
  if (!canSpeak() || !text.trim() || (!getProfile().speech && !opts.force)) return Promise.resolve();
  if (opts.interrupt) stopSpeaking();
  const owner = ownResource('speech');
  if (!owner.active) return Promise.resolve();
  return new Promise(resolve => {
    const timeout = setTimeout(owner.release, 1500 + text.length * 120);
    owner.cleanup(() => { clearTimeout(timeout); resolve(); });
    try { void speakRaw(text, opts).then(owner.release, owner.release); }
    catch { owner.release(); }
  });
}

function speakRaw(text: string, opts: { interrupt?: boolean; lang?: string; force?: boolean }): Promise<void> {
  const p = getProfile();
  if (!p.speech && !opts.force) return Promise.resolve();
  const lang = opts.lang ?? p.language;

  if (isNative) {
    const gen = nativeGeneration;
    nativeQueue = nativeQueue.then(() => (gen === nativeGeneration
      ? TextToSpeech.speak({ text, lang, rate: p.speechRate, pitch: 1, volume: 1, category: 'playback' }).catch(() => undefined)
      : undefined));
    return nativeQueue;
  }

  return new Promise((resolve) => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    const voice = pickVoice(lang);
    if (voice) u.voice = voice;
    u.rate = p.speechRate;
    u.onend = () => resolve();
    u.onerror = () => resolve();
    speechSynthesis.speak(u);
  });
}

export function stopSpeaking() {
  releaseResource('speech');
  if (isNative) { nativeGeneration++; nativeQueue = Promise.resolve(); void TextToSpeech.stop().catch(() => undefined); return; }
  if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
}

type RecognitionCtor = new () => any;
function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as any;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function canListen() { return isNative || (typeof window !== 'undefined' && recognitionCtor() !== null); }

export interface Listener { stop(): void }

/* Only one recogniser can use the microphone. Voice control runs in the background and pauses
 * while a foreground listener (captions, dictation, name alert) is active. */
let background: { pause(): void; resume(): void; cancel(): void } | null = null;
export function setBackgroundListener(b: typeof background) {
  releaseResource('resume voice');
  background = b;
}

interface ListenOptions {
  lang?: string;
  continuous?: boolean;
  onText: (text: string, final: boolean) => void;
  onEnd?: () => void;
  onError?: (message: string) => void;
  background?: boolean;
}

/** One microphone owner across dictation, captions, voice control and YAMNet.
 * Check the same owner after every permission, listener and restart await. */
export function listen(opts: ListenOptions): Listener | null {
  if (!canListen()) {
    opts.onError?.('Speech recognition is unavailable. Type instead.');
    return null;
  }
  if (!opts.background) background?.pause();
  const owner = ownResource('microphone', { exclusive: true, crossRoute: !!opts.background });
  owner.cleanup(() => {
    opts.onEnd?.();
    const suspended = background;
    if (opts.background || !suspended) return;
    // A new listener or a global Stop cancels any scheduled resumption.
    const wait = ownResource('resume voice', { exclusive: true, crossRoute: true });
    if (!wait.active) { suspended.cancel(); return; }
    const delay = setTimeout(() => {
      wait.release();
      if (suspended !== background) return;
      if (currentResources().includes('microphone')) suspended.cancel();
      else suspended.resume();
    }, 400);
    wait.cleanup(() => clearTimeout(delay));
  });
  if (!owner.active) return null;
  const fail = (message: string) => {
    if (!owner.active) return;
    try { opts.onError?.(message); } finally { owner.release(); }
  };
  if (isNative) void listenNative(owner, opts, fail);
  else listenBrowser(owner, opts, fail);
  return owner.active ? { stop: owner.release } : null;
}

type Fail = (message: string) => void;
function listenBrowser(owner: ResourceOwner, opts: ListenOptions, fail: Fail) {
  const Ctor = recognitionCtor();
  if (!Ctor) { fail('Speech recognition unavailable. Type instead.'); return; }
  let rec: any;
  let timer: ReturnType<typeof setTimeout> | undefined;
  owner.cleanup(() => {
    clearTimeout(timer);
    if (!rec) return;
    rec.onend = rec.onerror = rec.onresult = null;
    if (rec.abort) rec.abort(); else rec.stop();
  });
  const start = () => {
    if (!owner.active) return;
    try {
      const active = rec = new Ctor();
      active.lang = opts.lang ?? getProfile().language;
      active.interimResults = true;
      active.continuous = !!opts.continuous;
      active.maxAlternatives = 1;
      active.onresult = (e: any) => {
        for (let i = e.resultIndex; i < e.results.length; i++) {
          if (!owner.active || rec !== active) return;
          const r = e.results[i];
          opts.onText(r[0].transcript.trim(), r.isFinal);
        }
      };
      active.onerror = (e: any) => {
        if (rec !== active || !owner.active || e.error === 'no-speech') return;
        if (e.error === 'aborted') { owner.release(); return; }
        if (e.error === 'not-allowed') fail('Microphone permission was denied.');
        else if (e.error === 'network') fail('Speech recognition needs a connection here. Try typing.');
        else fail('Speech recognition failed. Try typing.');
      };
      active.onend = () => {
        if (rec !== active || !owner.active) return;
        rec = null;
        if (opts.continuous) timer = setTimeout(start, 250);
        else owner.release();
      };
      active.start();
    } catch { fail('Speech recognition could not start. Try typing.'); }
  };
  start();
}

/** In this Capacitor version listeningState "stopped" precedes onResults.
 * Ask for the final, call-scoped result instead of promoting an interim phrase
 * to a command or accepting a global event from a different listening session. */
async function listenNative(owner: ResourceOwner, opts: ListenOptions, fail: Fail) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let started = false;
  owner.cleanup(() => {
    clearTimeout(timer);
    if (started) void SpeechRecognition.stop().catch(() => undefined);
  });

  const start = async () => {
    if (!owner.active) return;
    started = true;
    try {
      const result = await SpeechRecognition.start({
        language: opts.lang ?? getProfile().language, maxResults: 1, partialResults: false, popup: false
      });
      if (!owner.active) return;
      const final = result.matches?.[0]?.trim();
      if (final) opts.onText(final, true);
    } catch (e: unknown) {
      if (!owner.active) return;
      const message = e instanceof Error ? e.message : String(e);
      if (!/no match|no speech input|didn't understand/i.test(message)) {
        fail('Speech recognition could not start. Try typing.');
        return;
      }
    }
    if (!owner.active) return;
    if (opts.continuous) timer = setTimeout(start, 350);
    else owner.release();
  };

  try {
    const { available } = await SpeechRecognition.available();
    if (!owner.active) return;
    if (!available) { fail('Speech recognition unavailable on this phone. Try typing.'); return; }
    const perm = await SpeechRecognition.requestPermissions();
    if (!owner.active) return;
    if (perm.speechRecognition !== 'granted') { fail('Microphone permission was denied.'); return; }
    await start();
  } catch { fail('Speech recognition could not start. Try typing.'); }
}
