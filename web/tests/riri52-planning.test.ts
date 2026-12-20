import {describe,it,expect,vi,afterEach} from 'vitest';
import {busyTimes,conflicts,nextSlot} from '../src/modules/plans/data';
import {askGemma,beginJourney,journeyCommand,planGoal,resetSession,takeGoal} from '../src/modules/companion/session';
import {observe} from '../src/core/context5';
import {promptFor,allowedRequest,matchesFor,groundPlan} from '../src/modules/companion/planner';

afterEach(()=>{resetSession();vi.unstubAllGlobals();});
describe('Riri 5.2 demo planning and study',()=>{
  it('keeps the study question off the URL and never attaches recent sensor labels',()=>{
    vi.stubGlobal('location',{hash:'#/'});
    observe('vision','chair ahead');
    const goal='Why do we see lightning before we hear thunder?';
    askGemma(goal);
    expect(location.hash).toBe('/companion?mode=study');
    expect(takeGoal()).toMatchObject({goal,kind:'answer',observations:[]});
    expect(takeGoal()).toBeNull();
  });
  it('delivers requests to the already mounted setup screen',()=>{
    vi.stubGlobal('location',{hash:'#/companion?model=1'});
    const events=new EventTarget(),consume=vi.fn();
    events.addEventListener('riri:plan',consume);
    vi.stubGlobal('window',events);
    planGoal('Read the board and study my notes');
    expect(consume).toHaveBeenCalledTimes(1);
    expect(takeGoal()?.kind).toBe('plan');
    askGemma('How does an eclipse work?');
    expect(consume).toHaveBeenCalledTimes(2);
    expect(takeGoal()?.kind).toBe('answer');
  });
  it('rejects private information, payment requests and immediate navigation decisions',()=>{
    vi.stubGlobal('location',{hash:'#/'});
    for(const text of ['OTP 123456','Pay ₹200','is it safe to cross?']){
      askGemma(text);expect(takeGoal()).toBeNull();
    }
    expect(location.hash).toBe('#/');
  });
  it('supports immediate local planning and backtracking without auto-starting a camera',()=>{
    vi.stubGlobal('location',{hash:'#/'});
    const text='Check an accessible entrance, talk at reception and read the appointment slip.';
    expect(allowedRequest(text)).toBe(true);
    const local=matchesFor(text,true);
    expect(local).toEqual(['routes','talk','read']);
    expect(groundPlan(text,['guide','read'],true)).toEqual(local);
    expect(promptFor(text,[],true,'English')).toContain(text);
    beginJourney(local,'Offline match');
    journeyCommand('next plan step');journeyCommand('next plan step');
    expect(location.hash).toBe('/read');
    journeyCommand('previous plan step');expect(location.hash).toBe('/talk');
    journeyCommand('end plan');expect(journeyCommand('previous plan step')).toBeUndefined();
  });
});

const calendar=(...events:string[])=>['BEGIN:VCALENDAR',...events.map(body=>'BEGIN:VEVENT\n'+body+'\nEND:VEVENT'),'END:VCALENDAR'].join('\n').replaceAll('\n','\r\n');
describe('Calendar overlap on exported calendars',()=>{
  it('checks both UTC and named India timestamps, including folded lines, without keeping titles',()=>{
    const result=busyTimes(calendar(
      'DTSTART;TZID=Asia/Kolkata:20290412T100000\nDTEND;TZID=Asia/Kolkata:20290412T110000\nSUMMARY:Secret appointment',
      'DTSTART:20290412T0445\n 00Z\nDTEND:20290412T050000Z'));
    expect(JSON.stringify(result)).not.toContain('Secret');
    expect(result.skipped).toBe(0);
    const start=Date.parse('2029-04-12T10:20:00+05:30');
    expect(conflicts(result.times,start,start+60000)).toBe(2);
  });
  it('respects exclusive all-day ends and finds a full duration between adjacent meetings',()=>{
    const result=busyTimes(calendar(
      'DTSTART;VALUE=DATE:20290411',
      'DTSTART;VALUE=DATE:20290412\nDTEND;VALUE=DATE:20290414'));
    const t=new Date('2029-04-11T09:30:00').getTime();
    expect(result.skipped).toBe(0);
    expect(nextSlot(result.times,t,30)).toEqual(new Date('2029-04-14T00:00:00'));
    const minute=60000;
    const times=[{from:21*minute,to:28*minute},{from:0,to:16*minute}];
    expect(nextSlot(times,0,5)?.getTime()).toBe(16*minute);
    expect(nextSlot(times,0,10)?.getTime()).toBe(28*minute);
    expect(nextSlot(times,0,1441)).toBeNull();
  });
  it('skips recurring, malformed, ambiguous, unavailable zones and free events',()=>{
    const event='DTSTART:20290412T100000\nDTEND:20290412T110000';
    const result=busyTimes(calendar(event+'\nRRULE:FREQ=DAILY',event+'\nTRANSP:TRANSPARENT',
      'DTSTART;TZID=Unknown/Zone:20290412T100000\nDTEND:20290412T110000Z',
      event+'\nDTSTART:20290412T100000',event.replace('20290412','20290230')));
    expect(result).toEqual({times:[],skipped:4});
    expect(()=>busyTimes('BEGIN:VCALENDAR\nBEGIN:VEVENT')).toThrow();
  });
});
