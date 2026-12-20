import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getProfile, migrateProfile, resetProfile, updateProfile } from '../src/core/profile';
import { stopAll } from '../src/core/feedback';
import { currentResources, ownResource } from '../src/core/resources';
import { listen, localVoiceChoices, speak } from '../src/core/speech';
import { COMMAND_WINDOW_MS, getWakeState, setWakePreferences, wakeMatch } from '../src/core/wake';
import { startVoiceControl } from '../src/core/voice';

let result: (event:unknown)=>void;
function say(text:string,final=true,confidence=1) {
  result({resultIndex:0,results:[{0:{transcript:text,confidence},isFinal:final}]});
}
beforeEach(()=>{
  vi.useFakeTimers();
  vi.stubGlobal('location',{hash:'#/'});
  vi.stubGlobal('window',{SpeechRecognition:class {
    onresult!:typeof result;
    start(){ result=this.onresult; }
    abort(){}
  }});
});
afterEach(()=>{
  stopAll();
  resetProfile();
  vi.useRealTimers();vi.unstubAllGlobals();
});

describe('Foreground Hey Riri command gate',()=>{
  it('does not start a mic when saved, including after migration',()=>{
    setWakePreferences({wakePrefix:true});
    expect(currentResources()).toEqual([]);
    expect(getWakeState()).toBe('off');
    expect(migrateProfile({...getProfile(),voiceControl:true,wakeSensitivity:'unknown'})).toMatchObject({
      wakePrefix:true,wakeSensitivity:'strict',voiceControl:false
    });
  });
  it('does not forward private speech, unmatched words, low-confidence starts, interim text or echoes',()=>{
    setWakePreferences({wakePrefix:true});
    const onText=vi.fn();
    listen({background:true,onText});
    say('open Walk');say('somebody said Hey Riri open Walk');say('hey Ririanna');say('hey riri',false);
    say('Hey Riri open Walk',true,.41);
    const echo=ownResource('speech');
    say('Hey Riri, open Walk');echo.release();
    expect(onText).not.toHaveBeenCalled();
    expect(getWakeState()).toBe('waiting');
    say('Hey Riri, amount 280.50');
    expect(onText).toHaveBeenCalledExactlyOnceWith('amount 280.50',true);
    expect(getWakeState()).toBe('waiting');
  });
  it('opens the separate turn once, expires at seven seconds and closes on Stop all',()=>{
    setWakePreferences({wakePrefix:true});
    const onText=vi.fn();
    listen({background:true,continuous:true,onText});
    say('Hey, Ririanna');
    expect(getWakeState()).toBe('waiting');
    say('Hey, Riri!');
    expect(getWakeState()).toBe('ready');
    say('open',false);say('open Walk');say('start');
    expect(onText.mock.calls).toEqual([['open Walk',true]]);
    expect(getWakeState()).toBe('waiting');
    say('Hey Riri');
    vi.advanceTimersByTime(COMMAND_WINDOW_MS);
    say('open talk');
    expect(onText).toHaveBeenCalledOnce();
    say('Hey Riri');
    stopAll();
    expect(getWakeState()).toBe('off');
    expect(vi.getTimerCount()).toBe(0);
    expect(currentResources()).toEqual([]);
  });
  it('uses word confidence on Vosk, with exact prefix fallback if the provider has no scores',()=>{
    expect(wakeMatch('Hey Riri, read','strict',[.9,.79,.95])).toBeUndefined();
    expect(wakeMatch('Hey Riri, read','strict',[.9,.84,.2])).toBe('read');
    expect(wakeMatch('Hey re re read','flexible',[.9,.8,.7])).toBe('read');
    expect(wakeMatch('Hey really pay','flexible')).toBeUndefined();
    expect(wakeMatch('हे रिरी पढ़ो','strict')).toBe('पढ़ो');
    expect(wakeMatch('Riri','strict')).toBeUndefined();
    expect(wakeMatch('Riri','flexible')).toBe('');
  });
  it('lets Stop through the closed gate without a prefix',()=>{
    setWakePreferences({wakePrefix:true});
    startVoiceControl();
    say('Stop all',true,.2);
    expect(location.hash).toBe('/stopped');
    expect(getWakeState()).toBe('off');
    expect(currentResources()).toEqual([]);
  });
  it('never filters foreground Ask, captions or dictation, and does not revive a stale open window',()=>{
    setWakePreferences({wakePrefix:true});
    startVoiceControl();say('Hey Riri');
    const onText=vi.fn();
    const foreground=listen({onText});
    expect(getWakeState()).toBe('off');
    say('Read my note');say('Wait at the next bus stop');
    expect(onText.mock.calls).toEqual([['Read my note',true],['Wait at the next bus stop',true]]);
    foreground?.stop();vi.advanceTimersByTime(500);
    expect(getWakeState()).toBe('waiting');
    say('open Walk');
    expect(location.hash).toBe('#/');
    say('Hey Riri open Walk');
    expect(location.hash).toBe('/guide');
  });
  it('fails closed on microphone denial without retries',()=>{
    setWakePreferences({wakePrefix:true});
    vi.stubGlobal('window',{SpeechRecognition:class {
      onerror!:(error:unknown)=>void;
      start(){this.onerror({error:'not-allowed'});}
      abort(){}
    }});
    const onError=vi.fn();
    expect(listen({background:true,onText:vi.fn(),onError})).toBeNull();
    expect(onError).toHaveBeenCalledExactlyOnceWith('Microphone permission was denied.');
    expect(currentResources()).toEqual([]);
    expect(getWakeState()).toBe('off');
  });
});

describe('Installed voice preferences',()=>{
  const voices=[
    {lang:'en-IN',name:'Network',voiceURI:'remote',localService:false},
    {lang:'hi-IN',name:'Hindi',voiceURI:'hi',localService:true},
    {lang:'en-GB',name:'English',voiceURI:'gb',localService:true},
    {lang:'en-GB',name:'English',voiceURI:'gb-2',localService:true}
  ];
  it('retains native indices despite filtering, with unambiguous duplicate names',()=>{
    const list=localVoiceChoices(voices,'en-IN');
    expect(list.map(v=>v.index)).toEqual([2,3]);
    expect(list[0].label).not.toBe(list[1].label);
    expect(localVoiceChoices([...voices].reverse(),'hi-IN').map(v=>v.id)).toEqual(['hi']);
  });
  it('selects the local voice for the requested language and falls back if it disappears',async()=>{
    const spoken:any[]=[];
    vi.stubGlobal('speechSynthesis',{getVoices:()=>voices,speak:(u:any)=>{spoken.push(u);u.onend();},cancel(){}});
    vi.stubGlobal('SpeechSynthesisUtterance',class{});
    const {installedVoices}=await import('../src/core/speech');
    await installedVoices('en-IN');
    updateProfile({englishVoice:'gb-2',hindiVoice:'hi'});
    await speak('sample');await speak('नमस्ते',{lang:'hi-IN'});
    updateProfile({englishVoice:'lost'});
    await speak('fallback');
    expect(spoken.map(u=>u.voice.voiceURI)).toEqual(['gb-2','hi','gb']);
  });
});
