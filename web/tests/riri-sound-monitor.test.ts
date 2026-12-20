import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const classifier = vi.hoisted(() => ({ classify: vi.fn() }));
vi.mock('../src/core/models', () => ({ audioClassifier: async () => classifier }));

import { currentResources, ownResource, releaseResources } from '../src/core/resources';
import { monitorSounds } from '../src/modules/sound/useRoadAlerts';

describe('Road and Sound microphone pipeline', () => {
  const stop = vi.fn();
  const close = vi.fn().mockResolvedValue(undefined);
  const track = { stop, addEventListener:vi.fn(), removeEventListener:vi.fn() };
  const stream = {getAudioTracks:()=>[track], getTracks:()=>[track]};
  const getUserMedia = vi.fn();
  const process = {connect:vi.fn(), disconnect:vi.fn(), onaudioprocess:null as null|((e:unknown)=>void)};
  const error = vi.fn();
  const result = vi.fn();
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('location',{protocol:'https:'});
    vi.stubGlobal('navigator',{mediaDevices:{getUserMedia}});
    vi.stubGlobal('window',{setInterval});
    vi.stubGlobal('AudioContext',class {
      sampleRate=16000;
      state='running';
      close=close;
      createMediaStreamSource(){ return {connect:vi.fn(),disconnect:vi.fn()}; }
      createScriptProcessor(){ return process; }
      createGain(){ return {gain:{value:1},connect:vi.fn(),disconnect:vi.fn()}; }
    });
    getUserMedia.mockResolvedValue(stream);
  });
  afterEach(() => {
    releaseResources();
    vi.clearAllMocks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  it('stops a late grant before starting the model',async()=>{
    let grant!: ()=>void;
    getUserMedia.mockImplementation(()=>new Promise(resolve=>{grant=()=>resolve(stream);}));
    const pending=monitorSounds(ownResource('microphone'), result, error);
    releaseResources();
    grant();
    await pending;
    expect(stop).toHaveBeenCalledOnce();
    expect(result).not.toHaveBeenCalled();
    expect(classifier.classify).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
  it('uses fresh samples, emits scores, and closes the stream on route exit',async()=>{
    classifier.classify.mockReturnValue([{classifications:[{categories:[{categoryName:'Siren',score:.91,index:5}]}]}]);
    await monitorSounds(ownResource('microphone'),result,error);
    const emit=process.onaudioprocess!;
    emit({inputBuffer:{getChannelData:()=>new Float32Array(16000).fill(.5)}});
    vi.advanceTimersByTime(960);
    expect(result).toHaveBeenCalledOnce();
    expect(result.mock.calls[0][0]).toMatchObject({rms:.5,scores:{Siren:.91}});
    expect(result.mock.calls[0][0].vec[5]).toBe(.91);
    releaseResources('route');
    expect(currentResources()).toEqual([]);
    expect(close).toHaveBeenCalledOnce();
    expect(stop).toHaveBeenCalledOnce();
    expect(process.onaudioprocess).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    expect(error).not.toHaveBeenCalled();
  });
  it('shows failure and releases resources if no samples arrive',async()=>{
    await monitorSounds(ownResource('microphone'),result,error);
    vi.advanceTimersByTime(3000);
    expect(currentResources()).toEqual([]);
    expect(error).toHaveBeenCalledExactlyOnceWith('No microphone input. Restart sound alerts.');
    expect(stop).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
});
