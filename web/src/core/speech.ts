import { Capacitor } from '@capacitor/core';
import { TextToSpeech } from '@capacitor-community/text-to-speech';
import { getProfile } from './profile';
import { listenEnglish } from './localSpeech';

/*
 * Text to speech and speech to text.
 *  - English input uses the packaged Vosk model. Hindi requires local browser recognition.
 *  - Speech output uses installed local voices or the Capacitor Android TTS plugin.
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
  const local = exact.find((v) => v.localService);
  if (local) return local;
  const base = lang.split('-')[0];
  return voices.find((v) => v.lang.startsWith(base) && v.localService);
}

export function canSpeak() { return isNative || typeof speechSynthesis !== 'undefined'; }

/* Native TTS speaks one utterance at a time, so queued sentences are chained here. */
let nativeQueue: Promise<void> = Promise.resolve();
let nativeGeneration = 0;

let speaking = 0;
let speechGeneration = 0;
/** True while Guide is talking (voice control ignores what it hears meanwhile). */
export function isSpeaking() { return speaking > 0; }

/** Speaks text. Resolves when it has finished (or was interrupted). */
export function speak(text: string, opts: { interrupt?: boolean; lang?: string; force?: boolean } = {}): Promise<void> {
  if (!canSpeak() || !text.trim()) return Promise.resolve();
  const p0 = getProfile();
  if (!p0.speech && !opts.force) return Promise.resolve();
  if (opts.interrupt) stopSpeaking();
  const token = speechGeneration;
  speaking++;
  let done = false;
  const finish = () => { if (!done && token === speechGeneration) { done = true; speaking = Math.max(0, speaking - 1); } };
  setTimeout(finish, 1500 + text.length * 120); // safety net if an engine never reports the end
  return speakRaw(text, { ...opts, interrupt: false }).finally(finish);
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
    if (!voice) { resolve(); return; }
    u.voice = voice;
    setTimeout(resolve, 1500 + text.length * 120);
    u.rate = p.speechRate;
    u.onend = () => resolve();
    u.onerror = () => resolve();
    speechSynthesis.speak(u);
  });
}

export function stopSpeaking() {
  speechGeneration++;
  speaking = 0;
  if (isNative) { nativeGeneration++; nativeQueue = Promise.resolve(); void TextToSpeech.stop().catch(() => undefined); return; }
  if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
}

type RecognitionCtor = new () => any;
function recognitionCtor(): RecognitionCtor | null {
  const w = window as any;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function canListen(lang: string = getProfile().language) {
  if (typeof window === 'undefined') return false;
  if (lang.startsWith('en')) return !!navigator.mediaDevices?.getUserMedia && !!window.AudioContext;
  const Ctor = recognitionCtor();
  return !!Ctor && 'processLocally' in Ctor.prototype;
}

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
  onStatus?: (message: string) => void;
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
  if ((opts.lang ?? getProfile().language).startsWith('en')) return listenEnglish(opts, isSpeaking);
  const Ctor = recognitionCtor();
  if (!Ctor || !('processLocally' in Ctor.prototype)) {
    opts.onError?.('Offline Hindi recognition needs a compatible local language pack. Switch to English or type.');
    return null;
  }
  let stopped = false;
  let rec: any;
  const start = () => {
    rec = new Ctor();
    rec.processLocally = true;
    rec.onstart = () => opts.onStatus?.('Listening');
    rec.lang = opts.lang ?? getProfile().language;
    rec.interimResults = true;
    rec.continuous = !!opts.continuous;
    rec.maxAlternatives = 1;
    rec.onresult = (e: any) => {
      if (stopped) return;
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        opts.onText(r[0].transcript.trim(), r.isFinal);
      }
    };
    rec.onerror = (e: any) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      if (e.error === 'not-allowed') { stopped = true; opts.onError?.('Microphone permission was denied.'); return; }
      stopped = true;
      if (e.error === 'language-not-supported') { opts.onError?.('Install the offline Hindi pack or use English.'); return; }
      opts.onError?.(`Speech recognition error: ${e.error}`);
    };
    rec.onend = () => {
      if (!stopped && opts.continuous) { try { start(); } catch { stopped = true; opts.onEnd?.(); } }
      else opts.onEnd?.();
    };
    try { rec.start(); } catch (err) { stopped = true; opts.onError?.(String(err)); opts.onEnd?.(); }
  };
  start();
  return { stop() { stopped = true; try { rec?.stop(); } catch { /* ignore */ } } };
}
