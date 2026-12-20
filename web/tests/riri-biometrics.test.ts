import { afterEach, describe, expect, it, vi } from 'vitest';
const bridge = vi.hoisted(()=>({
  available: vi.fn(()=>true),
  status: vi.fn(),
  cancel: vi.fn().mockResolvedValue(undefined),
  compare: vi.fn(),
  enroll: vi.fn(),
}));
vi.mock('@capacitor/core',()=>({
  Capacitor: { isNativePlatform:()=>true, getPlatform:()=> 'android', isPluginAvailable:bridge.available },
  registerPlugin:()=>bridge
}));
vi.mock('@capacitor-community/speech-recognition',()=>({SpeechRecognition:{}}));
vi.mock('@capacitor-community/text-to-speech',()=>({TextToSpeech:{stop:vi.fn().mockResolvedValue(undefined)}}));

import { addPerson, allPeople, clearPeople, DIMENSIONS, enrollTemplate, removePerson } from '../src/modules/social/faces';
import { likelyName, compareOnce, enrollProtected } from '../src/modules/social/faceVault';
import { voiceCheckStatus } from '../src/modules/see/VoiceCheck';
import { stopAll } from '../src/core/feedback';

afterEach(()=>{ clearPeople(); vi.clearAllMocks(); });
const sample=(position=0)=>Array.from({length:DIMENSIONS},(_,i)=>i===position?1:0);

describe('Opt-in local recognition',()=>{
  it('requires three consistent templates and declines ambiguous candidates',()=>{
    expect(enrollTemplate([sample(),sample()])).toBeNull();
    expect(enrollTemplate([sample(),sample(),sample(1)])).toBeNull();
    expect(enrollTemplate([sample(),sample(),sample()])).toEqual(sample());
    expect(likelyName([{name:'A',score:.52}])).toBeNull();
    expect(likelyName([{name:'A',score:.91},{name:'B',score:.83}])).toBeNull();
    expect(likelyName([{name:'A',score:.91},{name:'B',score:.5}])).toBe('A');
  });
  it('never compares or stores a template without permission',async()=>{
    await expect(enrollProtected('Alex',sample(),false)).rejects.toThrow();
    await expect(enrollProtected('Alex',sample().slice(1),true)).rejects.toThrow();
    expect(bridge.enroll).not.toHaveBeenCalled();
    expect(await compareOnce(sample(),false,true)).toContain('permission');
    expect(bridge.compare).not.toHaveBeenCalled();
  });
  it('clears temporary copies, including when the user forgets one person',async()=>{
    addPerson('Alex',sample()); addPerson('Dee',sample(1));
    const [a,b] = allPeople();
    expect(await compareOnce(sample(),true,false)).toMatch(/may be Alex.*confirm/);
    expect(bridge.compare).not.toHaveBeenCalled();
    removePerson(a.id);
    expect(a.vector.every(x=>!x)).toBe(true);
    expect(b.vector[1]).toBe(1);
    clearPeople();
    expect(b.vector.every(x=>!x)).toBe(true);
    expect(allPeople()).toHaveLength(0);
  });
  it('fails closed if native speaker status is missing, unreadable or unrecognized',async()=>{
    bridge.available.mockReturnValueOnce(false);
    expect(await voiceCheckStatus()).toBe('unavailable');
    bridge.status.mockRejectedValueOnce(new Error('unreadable'))
      .mockResolvedValueOnce({state:null}).mockResolvedValueOnce({state:'enrolled'}).mockResolvedValueOnce({state:'off'});
    expect(await voiceCheckStatus()).toBe('unavailable');
    expect(await voiceCheckStatus()).toBe('unavailable');
    expect(await voiceCheckStatus()).toBe('enrolled');
    expect(await voiceCheckStatus()).toBe('off');
  });
  it('invalidates native challenges and unclaimed proofs on stop, after the view closes',()=>{
    stopAll();
    expect(bridge.cancel).toHaveBeenCalledOnce();
  });
});
