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

let speaking = 0;
/** True while Guide is talking (voice control ignores what it hears meanwhile). */
export function isSpeaking() { return speaking > 0; }

/** Speaks text. Resolves when it has finished (or was interrupted). */
export function speak(text: string, opts: { interrupt?: boolean; lang?: string; force?: boolean } = {}): Promise<void> {
  if (!canSpeak() || !text.trim()) return Promise.resolve();
  const p0 = getProfile();
  if (!p0.speech && !opts.force) return Promise.resolve();
  speaking++;
  let done = false;
  const finish = () => { if (!done) { done = true; speaking = Math.max(0, speaking - 1); } };
  setTimeout(finish, 1500 + text.length * 120); // safety net if an engine never reports the end
  return speakRaw(text, opts).finally(finish);
}

function speakRaw(text: string, opts: { interrupt?: boolean; lang?: string; force?: boolean }): Promise<void> {
  const p = getProfile();
  if (!p.speech && !opts.force) return Promise.resolve();
  const lang = opts.lang ?? p.language;

  if (isNative) {
    if (opts.interrupt) { nativeGeneration++; void TextToSpeech.stop().catch(() => undefined); nativeQueue = Promise.resolve(); }
    const gen = nativeGeneration;
    nativeQueue = nativeQueue.then(() => (gen === nativeGeneration
      ? TextToSpeech.speak({ text, lang, rate: p.speechRate, pitch: 1, volume: 1, category: 'playback' }).catch(() => undefined)
      : undefined));
    return nativeQueue;
  }

  return new Promise((resolve) => {
    if (opts.interrupt) speechSynthesis.cancel();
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
  speaking = 0;
  if (isNative) { nativeGeneration++; nativeQueue = Promise.resolve(); void TextToSpeech.stop().catch(() => undefined); return; }
  if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
}

type RecognitionCtor = new () => any;
function recognitionCtor(): RecognitionCtor | null {
  const w = window as any;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function canListen() { return isNative || (typeof window !== 'undefined' && recognitionCtor() !== null); }

export interface Listener { stop(): void }

/* Only one recogniser can use the microphone. Voice control runs in the background and pauses
 * while a foreground listener (captions, dictation, name alert) is active. */
let background: { pause(): void; resume(): void } | null = null;
let foreground = 0;
export function setBackgroundListener(b: { pause(): void; resume(): void } | null) { background = b; }
function foregroundStarted() { foreground++; if (foreground === 1) background?.pause(); }
function foregroundEnded() { foreground = Math.max(0, foreground - 1); if (foreground === 0) setTimeout(() => { if (foreground === 0) background?.resume(); }, 400); }

/**
 * Starts recognition. `continuous` keeps restarting until stopped (used for captions and the
 * name wake word). Interim results are delivered with final=false.
 */
export function listen(opts: {
  lang?: string;
  continuous?: boolean;
  onText: (text: string, final: boolean) => void;
  onEnd?: () => void;
  onError?: (message: string) => void;
  background?: boolean;
}): Listener | null {
  if (!opts.background) {
    foregroundStarted();
    let ended = false;
    const end = () => { if (!ended) { ended = true; foregroundEnded(); } };
    const inner = listenInner({ ...opts, onEnd: () => { end(); opts.onEnd?.(); } });
    if (!inner) { end(); return null; }
    return { stop() { inner.stop(); setTimeout(end, 600); } };
  }
  return listenInner(opts);
}

function listenInner(opts: Parameters<typeof listen>[0]): Listener | null {
  if (isNative) return listenNative(opts);
  const Ctor = recognitionCtor();
  if (!Ctor) { opts.onError?.('Speech recognition is not available in this browser. You can type instead.'); return null; }
  let stopped = false;
  let rec: any;
  const start = () => {
    rec = new Ctor();
    rec.lang = opts.lang ?? getProfile().language;
    rec.interimResults = true;
    rec.continuous = !!opts.continuous;
    rec.maxAlternatives = 1;
    rec.onresult = (e: any) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        opts.onText(r[0].transcript.trim(), r.isFinal);
      }
    };
    rec.onerror = (e: any) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      if (e.error === 'not-allowed') { stopped = true; opts.onError?.('Microphone permission was denied.'); return; }
      if (e.error === 'network') { opts.onError?.('This browser needs a connection for speech recognition. Use typing, or install an offline language pack.'); stopped = true; return; }
      opts.onError?.(`Speech recognition error: ${e.error}`);
    };
    rec.onend = () => {
      if (!stopped && opts.continuous) { try { start(); } catch { stopped = true; opts.onEnd?.(); } }
      else opts.onEnd?.();
    };
    try { rec.start(); } catch (err) { opts.onError?.(String(err)); }
  };
  start();
  return { stop() { stopped = true; try { rec?.stop(); } catch { /* ignore */ } } };
}

/** Android SpeechRecognizer through the Capacitor plugin (uses offline packs when installed). */
function listenNative(opts: Parameters<typeof listen>[0]): Listener {
  let stopped = false;
  let last = '';
  const handles: { remove: () => Promise<void> }[] = [];
  const cleanup = () => { handles.splice(0).forEach((h) => void h.remove()); };

  const run = async () => {
    try {
      const { available } = await SpeechRecognition.available();
      if (!available) { opts.onError?.('Speech recognition is not available on this phone. You can type instead.'); opts.onEnd?.(); return; }
      const perm = await SpeechRecognition.requestPermissions();
      if (perm.speechRecognition !== 'granted') { opts.onError?.('Microphone permission was denied.'); opts.onEnd?.(); return; }
      handles.push(await SpeechRecognition.addListener('partialResults', (d: { matches: string[] }) => {
        const t = d.matches?.[0]?.trim();
        if (t) { last = t; opts.onText(t, false); }
      }));
      handles.push(await SpeechRecognition.addListener('listeningState', (d: { status: 'started' | 'stopped' }) => {
        if (d.status !== 'stopped') return;
        if (last) { opts.onText(last, true); last = ''; }
        if (!stopped && opts.continuous) setTimeout(() => { if (!stopped) void startOnce(); }, 250);
        else { cleanup(); opts.onEnd?.(); }
      }));
      await startOnce();
    } catch (e: any) {
      opts.onError?.(`Speech recognition error: ${e?.message ?? e}`);
      cleanup();
      opts.onEnd?.();
    }
  };
  const startOnce = () => SpeechRecognition.start({
    language: opts.lang ?? getProfile().language, maxResults: 1, partialResults: true, popup: false
  }).catch((e: any) => {
    // "No match" ends a quiet listening window; continuous mode simply starts again.
    if (!stopped && opts.continuous) setTimeout(() => { if (!stopped) void startOnce(); }, 400);
    else if (!/no match|didn't understand/i.test(String(e?.message))) opts.onError?.(String(e?.message ?? e));
  });

  void run();
  return { stop() { stopped = true; void SpeechRecognition.stop().catch(() => undefined); setTimeout(cleanup, 500); } };
}
