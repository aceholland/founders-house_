import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(()=>({
  start:vi.fn(),stop:vi.fn(),checkPermissions:vi.fn(),requestPermissions:vi.fn(),
  gate:vi.fn(),addListener:vi.fn(),remove:vi.fn(),speak:vi.fn(),deviceStart:vi.fn(),healthcheck:vi.fn()
}));
vi.mock('@capacitor/core',()=>({
  Capacitor:{isNativePlatform:()=>true,isPluginAvailable:(name:string)=>name==='RiriListen'},
  registerPlugin:()=>native
}));
vi.mock('@capacitor-community/text-to-speech',()=>({TextToSpeech:{speak:native.speak,stop:vi.fn().mockResolvedValue(undefined)}}));
vi.mock('@capacitor-community/speech-recognition',()=>({SpeechRecognition:{
  available:vi.fn().mockResolvedValue({available:true}),requestPermissions:vi.fn().mockResolvedValue({speechRecognition:'granted'}),
  start:native.deviceStart,stop:vi.fn().mockResolvedValue(undefined)
}}));

import { getProfile,resetProfile,updateProfile } from '../src/core/profile';
import { currentResources,releaseResources } from '../src/core/resources';
import { checkOfflineSpeech,listen,speak } from '../src/core/speech';

async function flush() { for(let i=0;i<12;i++)await Promise.resolve(); }

describe('Riri Live opt-in offline speech',()=>{
  beforeEach(()=>{
    vi.useFakeTimers();
    expect(getProfile().offlineSpeech).toBe(false);
    updateProfile({offlineSpeech:true});
    native.checkPermissions.mockResolvedValue({microphone:'granted'});
    native.requestPermissions.mockResolvedValue({microphone:'granted'});
    native.addListener.mockResolvedValue({remove:native.remove});
    native.remove.mockResolvedValue(undefined);
    for(const fn of [native.start,native.stop,native.gate])fn.mockResolvedValue(undefined);
  });
  afterEach(()=>{
    releaseResources();resetProfile();vi.clearAllMocks();vi.useRealTimers();
  });
  it('checks the model without permissions or opening a microphone',async()=>{
    native.healthcheck.mockResolvedValue({ok:true,reason:'silence'});
    expect(await checkOfflineSpeech()).toEqual({ok:true,reason:'silence'});
    expect(native.healthcheck).toHaveBeenLastCalledWith({lang:'en-US'});
    await checkOfflineSpeech('hi-IN');
    expect(native.healthcheck).toHaveBeenLastCalledWith({lang:'hi-IN'});
    expect(native.start).not.toHaveBeenCalled();
    expect(native.checkPermissions).not.toHaveBeenCalled();
    expect(native.requestPermissions).not.toHaveBeenCalled();
  });
  it('ignores late grants and handles denial without trying a network recognizer',async()=>{
    native.checkPermissions.mockResolvedValue({microphone:'prompt'});
    let grant!:()=>void;
    native.requestPermissions.mockImplementationOnce(()=>new Promise(resolve=>{
      grant=()=>resolve({microphone:'granted'});
    }));
    const first=listen({onText:vi.fn()});await flush();
    first?.stop();grant();await flush();
    const onError=vi.fn();
    native.requestPermissions.mockResolvedValue({microphone:'denied'});
    listen({onText:vi.fn(),onError});await flush();
    expect(onError).toHaveBeenCalledExactlyOnceWith('Microphone permission was denied.');
    expect(native.start).not.toHaveBeenCalled();
    expect(native.deviceStart).not.toHaveBeenCalled();
    expect(currentResources()).toEqual([]);
  });
  it('gates microphone audio through TTS, rejects stale sessions and releases one-shot listeners',async()=>{
    const onText=vi.fn();
    listen({onText});await flush();
    const [{id,turn}]=native.start.mock.calls[0];
    const emit=native.addListener.mock.calls[0][1];
    const result={id,turn,text:'please read',final:true};
    emit({...result,id:'stale'});
    let finish!:()=>void;
    native.speak.mockImplementation(()=>new Promise<void>(resolve=>{finish=resolve;}));
    const spoken=speak('Please read',{force:true});await flush();
    expect(native.gate).toHaveBeenLastCalledWith({id,turn:1,muted:true});
    emit({...result,turn:1});
    finish();await spoken;await flush();
    expect(native.gate).toHaveBeenLastCalledWith({id,turn:2,muted:false});
    emit(result);
    expect(onText).not.toHaveBeenCalled();
    emit({...result,turn:2});emit({...result,turn:2});
    expect(onText).toHaveBeenCalledExactlyOnceWith('please read',true);
    expect(native.remove).toHaveBeenCalledOnce();
    expect(native.stop).toHaveBeenCalledExactlyOnceWith({id});
    expect(currentResources()).toEqual([]);
  });
  it('switches between the two bundled models and ignores stale English captions',async()=>{
    const onText=vi.fn();
    const rec=listen({onText,continuous:true});await flush();
    const [{id,turn}]=native.start.mock.calls[0];
    const emit=native.addListener.mock.calls[0][1];
    emit({id,turn,text:'hello',final:false});
    emit({id,turn,text:'hello friend',final:true});
    expect(currentResources()).toEqual(['microphone']);
    rec!.stop();
    emit({id,turn,text:'ignore me',final:true});
    expect(onText.mock.calls).toEqual([['hello',false],['hello friend',true]]);
    expect(native.start.mock.calls[0][0].lang).toBe('en-US');
    listen({onText,lang:'hi-IN'});await flush();
    const [hi]=native.start.mock.calls[1];
    expect(hi.lang).toBe('hi-IN');
    expect(native.deviceStart).not.toHaveBeenCalled();
    native.addListener.mock.calls[1][1]({id:hi.id,turn:hi.turn,text:'नमस्ते',final:true});
    expect(onText).toHaveBeenLastCalledWith('नमस्ते',true);
  });
  it('honours the Hindi profile and never silently falls back to network speech',async()=>{
    updateProfile({language:'hi-IN'});
    const first=listen({onText:vi.fn()});await flush();
    expect(native.start.mock.calls[0][0].lang).toBe('hi-IN');
    first?.stop();
    const onError=vi.fn();
    listen({onText:vi.fn(),lang:'ta-IN',onError});await flush();
    expect(onError).toHaveBeenCalledOnce();
    expect(native.deviceStart).not.toHaveBeenCalled();
    expect(native.start).toHaveBeenCalledOnce();
  });
});
