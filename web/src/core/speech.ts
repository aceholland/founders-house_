import { currentResources, ownResource, releaseResource, type ResourceOwner } from './resources';
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { TextToSpeech } from '@capacitor-community/text-to-speech';
import { SpeechRecognition } from '@capacitor-community/speech-recognition';
import { getProfile } from './profile';
import { isSpokenStop } from './router';
import { openWakeSession, type Confidence } from './wake';
export { useWakeState } from './wake';

/*
 * Text to speech and speech to text.
 *  - In a browser: the Web Speech API (offline voices are used when installed).
 *  - In the Android app (Capacitor): Android's own TextToSpeech and SpeechRecognizer, because
 *    the Android WebView has no Web Speech API. Android TTS works offline with installed voices.
 */

export const isNative = Capacitor.isNativePlatform();

export function offlineSpeechAvailable() {
  return isNative && Capacitor.isPluginAvailable('RiriListen');
}

interface OfflineResult { id:string; turn:number; text?:string; final?:boolean; error?:string; end?:boolean; scores?:number[] }
interface SpeechGate { id:string; turn:number; muted:boolean }
type OfflineLanguage = 'hi-IN' | 'en-US';
interface OfflineSpeech {
  healthcheck(input:{lang:OfflineLanguage}): Promise<{ok:boolean; reason:string}>;
  checkPermissions(): Promise<{microphone:string}>;
  requestPermissions(): Promise<{microphone:string}>;
  start(input:SpeechGate & {continuous:boolean; commands:boolean; lang:OfflineLanguage}): Promise<void>;
  gate(input:SpeechGate): Promise<void>;
  stop(input:{id:string}): Promise<void>;
  addListener(event:'speech', receive:(event:OfflineResult)=>void): Promise<PluginListenerHandle>;
}
let offlinePlugin: OfflineSpeech | undefined;
export async function checkOfflineSpeech(lang:OfflineLanguage='en-US'): Promise<{ok:boolean; reason:string}> {
  if (!offlineSpeechAvailable()) return {ok:false, reason:'Offline speech requires Riri 5.'};
  try {
    const plugin = offlinePlugin ??= registerPlugin<OfflineSpeech>('RiriListen');
    return await plugin.healthcheck({lang});
  } catch { return {ok:false, reason:'Speech model check unavailable.'}; }
}
let nextSession = 0;
let gateSpeech: (()=>void) | undefined;

let voices: SpeechSynthesisVoice[] = [];
function refreshVoices() {
  if (typeof speechSynthesis === 'undefined') return;
  voices = speechSynthesis.getVoices();
}
if (!isNative && typeof speechSynthesis !== 'undefined') {
  refreshVoices();
  speechSynthesis.onvoiceschanged = refreshVoices;
}

interface InstalledVoice { lang:string; voiceURI:string; name:string; localService:boolean }
export interface VoiceChoice { id:string; label:string; index:number; lang:string }
function languageOf(lang:string) {return lang.toLowerCase().split(/[-_]/)[0];}
function selectedVoice(lang:string) {
  return languageOf(lang)==='en' ? getProfile().englishVoice : languageOf(lang)==='hi' ? getProfile().hindiVoice : '';
}

/** The Capacitor bridge accepts the original array index. Store the stable URI
 * instead and resolve it again after voice-pack changes or a device restart. */
export function localVoiceChoices(list:readonly InstalledVoice[], lang:string):VoiceChoice[] {
  const seen = new Set<string>();
  return list.flatMap((voice,index)=>{
    if (!voice.localService || !voice.voiceURI || !voice.lang || languageOf(voice.lang)!==languageOf(lang)
        || seen.has(voice.voiceURI)) return [];
    seen.add(voice.voiceURI);
    const name = voice.name || voice.voiceURI;
    return [{id:voice.voiceURI,index,lang:voice.lang,label:name+' · '+voice.lang}];
  }).map((item,_i,all)=>all.some(other=>other!==item && other.label===item.label)
    ? {...item,label:item.label+' · '+item.id} : item);
}

export async function installedVoices(lang:string): Promise<VoiceChoice[]> {
  if (isNative) return localVoiceChoices((await TextToSpeech.getSupportedVoices()).voices,lang);
  refreshVoices();
  return localVoiceChoices(voices,lang);
}

function pickVoice(lang: string): SpeechSynthesisVoice | undefined {
  const id=selectedVoice(lang);
  const preferred=id && voices.find(v=>v.localService && v.voiceURI===id && languageOf(v.lang)===languageOf(lang));
  if(preferred) return preferred;
  const exact = voices.filter((v) => v.lang.replace('_', '-') === lang);
  const local = exact.find((v) => v.localService);
  if (local) return local;
  const base = lang.split('-')[0];
  return voices.find((v) => languageOf(v.lang)===base && v.localService) ?? exact[0] ?? voices.find((v) => languageOf(v.lang)===base);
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
  gateSpeech?.();
  // The resource snapshot is published immediately after cleanup completes.
  owner.cleanup(()=>queueMicrotask(()=>gateSpeech?.()));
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
    const id=selectedVoice(lang);
    nativeQueue = nativeQueue.then(async () => {
      if (gen !== nativeGeneration) return;
      const voice = id ? (await installedVoices(lang).catch(()=>[])).find(v=>v.id===id) : undefined;
      if (gen !== nativeGeneration) return;
      const base = {text,lang,rate:p.speechRate,pitch:1,volume:1,category:'playback' as const};
      if (voice) {
        try { await TextToSpeech.speak({...base,lang:voice.lang,voice:voice.index}); return; }
        catch { if (gen !== nativeGeneration) return; }
      }
      await TextToSpeech.speak(base).catch(()=>undefined);
    });
    return nativeQueue;
  }

  return new Promise((resolve) => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    const voice = pickVoice(lang);
    if (voice) { u.voice = voice; u.lang = voice.lang; }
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

// The voice coordinator owns Stop all. Keep speech independent of feedback,
// which itself relies on this module to cancel output.
let spokenStop: (() => void) | undefined;
export function setSpokenStopHandler(handler: () => void) { spokenStop = handler; }

function deliver(opts: ListenOptions, text: string, final: boolean, score?: Confidence) {
  if (final && spokenStop && isSpokenStop(text)) {
    spokenStop();
    return;
  }
  if (opts.wake) {
    const accepted = opts.wake(text,final,isSpeaking(),score);
    if (accepted === undefined) return;
    if (final && spokenStop && isSpokenStop(accepted)) { spokenStop(); return; }
    text = accepted;
  }
  opts.onText(text, final);
}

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
  wake?: ReturnType<typeof openWakeSession>;
}

/** One microphone owner across dictation, captions, voice control and YAMNet.
 * Check the same owner after every permission, listener and restart await. */
export function listen(opts: ListenOptions): Listener | null {
  if (!canListen()) {
    opts.onError?.('Speech recognition is unavailable. Type instead.');
    return null;
  }
  const suspended = opts.background ? null : background;
  suspended?.pause();
  const owner = ownResource('microphone', { exclusive: true, crossRoute: !!opts.background });
  // Reserve permission to resume before a route transition starts releasing
  // resources. New ownership is deliberately blocked during that release.
  const wait = suspended && owner.active ? ownResource('resume voice', { exclusive: true, crossRoute: true }) : null;
  owner.cleanup(() => {
    opts.onEnd?.();
    if (!wait?.active || !suspended || suspended !== background) return;
    // A new listener or a global Stop cancels any scheduled resumption.
    const delay = setTimeout(() => {
      wait.release();
      if (suspended !== background) return;
      if (currentResources().includes('microphone')) suspended.cancel();
      else suspended.resume();
    }, 400);
    wait.cleanup(() => clearTimeout(delay));
  });
  if (!owner.active) return null;
  if (opts.background) opts = {...opts,wake:openWakeSession(owner)};
  const fail = (message: string) => {
    if (!owner.active) return;
    try { opts.onError?.(message); } finally { owner.release(); }
  };
  if (isNative && getProfile().offlineSpeech) {
    const locale = (opts.lang ?? getProfile().language).toLowerCase().split(/[-_]/)[0];
    if (locale !== 'hi' && locale !== 'en') fail('Offline speech supports Hindi and English. Choose a supported language in Settings.');
    else if (offlineSpeechAvailable()) void listenOffline(owner, opts, fail, locale === 'hi' ? 'hi-IN' : 'en-US');
    else fail('Offline speech unavailable. Choose device recognition in Settings.');
  } else if (isNative) void listenNative(owner, opts, fail);
  else listenBrowser(owner, opts, fail);
  return owner.active ? { stop: owner.release } : null;
}

type Fail = (message: string) => void;

/** Only a matching final may invoke a command. The native recognizer drains
 * and resets its audio when Riri speaks, and ignores older output epochs. */
async function listenOffline(owner: ResourceOwner, opts: ListenOptions, fail: Fail, lang:OfflineLanguage) {
  const plugin = offlinePlugin ??= registerPlugin<OfflineSpeech>('RiriListen');
  const id = Date.now() + '-' + (++nextSession);
  let turn = 0;
  let muted = isSpeaking();
  let starting = false;
  const failure = 'Offline recognition could not start. Check the microphone or type instead.';
  const gate = () => {
    if (!owner.active || muted === isSpeaking()) return;
    muted = isSpeaking();
    turn++;
    if (starting) void plugin.gate({id,turn,muted}).catch(()=>fail(failure));
  };
  gateSpeech = gate;
  owner.cleanup(() => {
    if (gateSpeech === gate) gateSpeech=undefined;
    if (starting) void plugin.stop({id}).catch(()=>undefined);
  });
  try {
    let permission = await plugin.checkPermissions();
    if (!owner.active) return;
    if (permission.microphone !== 'granted') permission = await plugin.requestPermissions();
    if (!owner.active) return;
    if (permission.microphone !== 'granted') { fail('Microphone permission was denied.');return; }
    const listener = await plugin.addListener('speech', event => {
      if (!owner.active || event.id !== id) return;
      if (event.error) { fail(event.error); return; }
      if (event.end) { owner.release(); return; }
      if (muted || isSpeaking() || turn !== event.turn || !event.text) return;
      const final = !!event.final;
      deliver(opts,event.text,final,event.scores);
      if (final && !opts.continuous) owner.release();
    });
    owner.cleanup(()=>{void listener.remove().catch(()=>undefined);});
    if (!owner.active) return;
    starting=true;
    await plugin.start({id,turn,muted,lang,continuous:!!opts.continuous,commands:!!opts.background});
  } catch { fail(failure); }
}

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
          // Some browsers use zero to signal that a score is unavailable.
          const confidence=r[0].confidence;
          deliver(opts, r[0].transcript.trim(), r.isFinal, confidence>0 ? confidence : undefined);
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
      if (final) deliver(opts, final, true);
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
