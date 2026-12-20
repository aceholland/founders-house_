import { afterEach, describe, expect, it, vi } from 'vitest';
import { stopAll } from '../src/core/feedback';
import {
  answer, forget, forgetAll, forgetObservations, isSensitiveMemory, observationMemoryEnabled,
  recall, remember, rememberObservation, rememberSpoken, reviseMemory, search, setObservationMemory
} from '../src/modules/scene/memory';

afterEach(()=>{
  vi.unstubAllGlobals();
  vi.useRealTimers();
  forgetAll();
});

describe('Evidence-backed local memory', ()=>{
  it('extracts spoken locations, follows exact links and recalls aliases', ()=>{
    const a = rememberSpoken('Hey Riri, please remember that I left my keys in my backpack.');
    const b = rememberSpoken('Remember the bag is on the table.');
    const c = remember('Kitchen','Table');
    const result = recall('Where did I put my keychain?');
    expect(result.ids).toEqual([a.id,b.id,c.id]);
    expect(result.message).toMatch(/You noted.*keys in backpack.*bag.*table.*Kitchen.*unverified/i);
    expect(recall('मेरी चाबी कहाँ है?').ids).toEqual(result.ids);
    expect(recall('What was in the kitchen?').ids).toEqual([c.id]);
    expect(recall('What was on the table?').ids).toEqual([b.id]);
    expect(search('desk').map(x=>x.m.id)).toEqual(expect.arrayContaining([b.id,c.id]));
  });
  it('handles change, edit and delete without retaining stale graph edges', ()=>{
    const old = rememberSpoken('Remember my wallet is in the drawer.');
    const latest = rememberSpoken('Remember I moved my wallet from the drawer to the shelf.');
    expect(recall("Where's my purse?").ids).toEqual([latest.id]);
    expect(recall('What is in the drawer?').ids).toEqual([]);
    expect(recall('Where was my wallet before?').ids).toEqual([latest.id,old.id]);
    expect(reviseMemory(latest.id!,'Wallet','Kitchen').ok).toBe(true);
    expect(answer('Where is my wallet?')).toContain('Kitchen');
    expect(answer('Where is my wallet?')).not.toContain('shelf');
    expect(forget(latest.id!)).toBe(true);
    expect(recall('Where is my wallet?').ids).toEqual([old.id]);
    expect(forget(old.id!)).toBe(true);
    expect(recall('Where is my wallet?').ids).toEqual([]);
  });
  it('does not join partial place names or follow cycles', ()=>{
    const a = rememberSpoken('Remember the glasses are on the red table');
    rememberSpoken('Remember the blue table is in the study');
    const b = rememberSpoken('Remember the red table is near the glasses');
    expect(recall('Where are my specs?').ids).toEqual([a.id]);
    expect(recall('Where is my red table?').ids).toEqual([b.id]);
    expect(answer('Where are my glasses?')).not.toContain('study');
  });
  it('accepts Hindi statements and direct English questions', ()=>{
    const a = rememberSpoken('याद रखो मेरी चाबी मेज पर है');
    expect(recall('where are the keys').ids).toEqual([a.id]);
    expect(recall('what is on the desk').ids).toEqual([a.id]);
  });
  it('accepts the voice router’s trailing argument and honors stop from any screen', ()=>{
    const a = rememberSpoken('that my keys are on the table');
    expect(a.ok).toBe(true);
    expect(recall('where are my keys').ids).toEqual([a.id]);
    setObservationMemory(true);
    stopAll();
    expect(rememberObservation(['cup']).ok).toBe(false);
    expect(recall('where are my keys').ids).toEqual([a.id]);
  });
  it('requires opt-in, suppresses repeats and separates camera evidence from personal notes', ()=>{
    vi.useFakeTimers();
    const n = rememberSpoken('Remember the phone is on the shelf');
    expect(rememberObservation(['phone']).ok).toBe(false);
    setObservationMemory(true);
    const seen = rememberObservation(['phone','person','Alice','Face ID','data:abc','123456','₹300'],'Porch');
    expect(seen.ok).toBe(true);
    expect(rememberObservation(['phone'],'porch').ok).toBe(false);
    expect(search('phone')[0].m.objects).toEqual(['phone']);
    expect(answer('Where did you see my mobile?')).toMatch(/Camera suggested.*at or near Porch.*unverified/);
    expect(recall('Alice').ids).toEqual([]);
    vi.advanceTimersByTime(600001);
    expect(rememberObservation(['phone'],'Porch').ok).toBe(true);
    expect(forgetObservations()).toBe(true);
    expect(observationMemoryEnabled()).toBe(false);
    expect(recall('Where is my phone?').ids).toEqual([n.id]);
    expect(recall('Where did you see my phone?').ids).toEqual([]);
  });
  it('bounds automatic history independently of manual notes', ()=>{
    const n = remember('home','book');
    setObservationMemory(true);
    for (let i=0;i<35;i++) expect(rememberObservation(['cup'],'Room '+i).ok).toBe(true);
    expect(search('cup')).toHaveLength(30);
    expect(recall('book').ids).toEqual([n.id]);
  });
  it('rejects common forms of sensitive data and ambiguous commands', ()=>{
    for(const text of ['UPI PIN 9876','secret','name@bank','₹200','upi://pay','passcode','OTP 1234',
      'a 123 456','Face ID','face embedding','data:image/png;base64','पिन १२३४','credit card 1234','1234','P I N','O T P']) {
      expect(isSensitiveMemory(text)).toBe(true);
      expect(remember('home',text).ok).toBe(false);
      expect(remember(text,'table').ok).toBe(false);
      expect(recall(text).ids).toEqual([]);
    }
    for (const text of ['Remember','Remember that','Remember this','Remember where are my keys?','Stop']) {
      expect(rememberSpoken(text).ok).toBe(false);
    }
  });
  it('loads older records, strips obsolete indexes and reports failed updates', async ()=>{
    vi.resetModules();
    const getItem=vi.fn(()=>JSON.stringify([
      {id:'old',note:'Keys',place:'Hall',at:1,vector:[1]},
      {id:'oldscan',note:'Seen: chair, person',objects:['chair','person'],place:'Office',at:2},
      {id:'invalid',note:'UPI PIN 1234',at:3},
    ]));
    const setItem=vi.fn();
    vi.stubGlobal('localStorage',{getItem,setItem,removeItem:vi.fn()});
    const m = await import('../src/modules/scene/memory');
    expect(m.answer('keys')).toMatch(/Earlier saved text.*Hall/);
    expect(m.answer('chair')).toMatch(/Camera suggested.*Office/);
    expect(m.remember('kitchen','cup').ok).toBe(true);
    expect(setItem.mock.calls[0][1]).not.toMatch(/vector|person|PIN/);
    setItem.mockImplementation(()=>{throw new Error('quota');});
    expect(m.forget('old')).toBe(false);
    expect(m.answer('keys')).toContain('Hall');
  });
});
