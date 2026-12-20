import {describe,it,expect,afterEach,vi} from 'vitest';
import {forgetSignals,observe,recentSignals} from '../src/core/context5';
import {Priority,SpeechCadence,stopAll} from '../src/core/feedback';
import {matchesFor,groundPlan,presets,readProposal,promptFor,allowedRequest,needsLiveCheck} from '../src/modules/companion/planner';
import {beginJourney,journeyCommand,planGoal,resetSession,takeGoal} from '../src/modules/companion/session';
import {getProfile,resetProfile,migrateProfile,updateProfile} from '../src/core/profile';
import {parseCommand} from '../src/core/router';

afterEach(()=>{resetSession();resetProfile();vi.unstubAllGlobals();});
describe('Riri 5 priorities and contexts',()=>{
  it('stops retriggering identical nonurgent sentences during short gaps but allows significant changes',()=>{
    const gate=new SpeechCadence();
    const e={priority:Priority.WARNING,key:'person',message:'Person on your left',risk:1,haptic:'nearLeft' as const};
    expect(gate.allow(e,0)).toBe(true);
    expect(gate.allow({...e,risk:1.3},1000)).toBe(false);
    expect(gate.allow({...e,haptic:'veryNearLeft'},1100)).toBe(true);
    expect(gate.allow({...e,priority:Priority.DANGER},1150)).toBe(true);
    expect(gate.allow({...e,priority:Priority.DANGER},1200)).toBe(true);
    expect(gate.allow(e,4200)).toBe(true);
  });
  it('orders by urgency, expires old sightings and clears on Stop',()=>{
    forgetSignals();observe('vision','chair ahead',{},0);
    observe('sound','horn',{urgent:true},100);
    observe('mobility','manual chair',{},110);
    expect(recentSignals(200).map(s=>s.channel)).toEqual(['sound','mobility','vision']);
    expect(recentSignals(4300).map(s=>s.channel)).toEqual(['sound','mobility']);
    stopAll();expect(recentSignals(4300)).toEqual([]);
  });
  it('erases observations on a turn and rejects identifiers and links',()=>{
    observe('vision','person left');observe('vision','');
    observe('hearing','user@example.org');observe('mobility','https://example.org');
    observe('sound','99999 88888');expect(recentSignals()).toEqual([]);
  });
  it('preserves hands-free preferences and never reopens a sensor at startup',()=>{
    updateProfile({describeChanges:false,readSteadyPrint:false,voiceControl:true});
    expect(migrateProfile(getProfile())).toMatchObject({describeChanges:false,readSteadyPrint:false,voiceControl:false});
    expect(parseCommand('guide me')).toEqual({kind:'see'});
  });
});
describe('Offline reasoning boundaries',()=>{
  it('resolves observed model mistakes for school, access and reception in request order',()=>{
    expect(groundPlan(presets[0].prompt,['media','read','notebook'],true)).toEqual(['class','read','notebook']);
    expect(groundPlan(presets[1].prompt,['control','talk','read'],true)).toEqual(['routes','talk','read']);
    expect(groundPlan('I need to reach a classroom in my wheelchair and follow my teacher',['routes','guide','class'],true)).toEqual(['routes','class']);
    expect(groundPlan('check an entrance then speak at reception',['control','talk','read'],true)).toEqual(['routes','talk']);
    expect(groundPlan('find a ramp',['control','guide'],true)).toEqual(['routes']);
    expect(groundPlan('follow my teacher',['media'],true)).toEqual(['class']);
    expect(groundPlan('help me follow this discussion',['talk','notebook'],true)).toEqual(['talk','notebook']);
  });
  it('ignores arbitrary generated routes, actions, duplicate steps and generated claims',()=>{
    for(const out of ['{}','{"steps":["pay"]}','{"steps":["constructor"]}','{"steps":["see","see"]}','{"steps":["see?start=1"]}','{"steps":["assistant"]}','{"steps":["https://example.org"]}']){
      expect(readProposal(out,false)).toBeNull();
    }
    expect(readProposal('{"steps":["routes","talk"],"reply":"It is safe to cross"}',true)).toEqual({tools:['routes','talk'],reply:'Routes & hazards → Talk'});
  });
  it('excludes private data and real-time movement decisions',()=>{
    for(const v of ['send money','pay somebody','OTP: 0555','upi://pay','मेरे पैसे भेज दो'])expect(allowedRequest(v)).toBe(false);
    expect(needsLiveCheck('is it safe to cross?')).toBe(true);
    expect(needsLiveCheck('check accessibility for class')).toBe(false);
    expect(matchesFor('check the entrance then talk then read',true)).toEqual(['routes','talk','read']);
    expect(matchesFor('check battery and open a phone app',false)).toEqual([]);
  });
  it('keeps four bounded signals and one long user request inside the native input limit',()=>{
    for(const channel of ['vision','sound','hearing','mobility'] as const)observe(channel,'a'.repeat(250));
    expect(promptFor('w'.repeat(600),recentSignals(),true,'en-IN').length).toBeLessThanOrEqual(2400);
  });
  it('carries a single-use request across the route change without leaking it to a URL',()=>{
    vi.stubGlobal('location',{hash:'#/'});
    observe('vision','chair left');
    planGoal('Help me study a chemistry lecture');
    expect(location.hash).toBe('/companion');
    expect(takeGoal()?.observations[0].text).toBe('chair left');
    expect(takeGoal()).toBeNull();
  });
  it('requires a deliberate Next to navigate and disposes planned steps',()=>{
    vi.stubGlobal('location',{hash:'#/'});
    beginJourney(['routes','talk'],'Routine');
    expect(location.hash).toBe('/routes');
    expect(journeyCommand('yes')).toBeUndefined();
    expect(location.hash).toBe('/routes');
    journeyCommand('next plan step');
    expect(location.hash).toBe('/talk');
    resetSession();
    expect(journeyCommand('resume plan')).toBeUndefined();
  });
});
