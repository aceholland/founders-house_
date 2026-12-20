import {describe,it,expect} from 'vitest';
import {safeThreads,followUp,sample,sampleQuestion} from '../src/modules/notebook/threads';
import {encode,decode,pieces,selectContext} from '../src/modules/notebook/span';
import {routelist,preset,safePlan,appointmentTime,parseAppointment,busyTimes,conflicts,trimHistory,replyDraft} from '../src/modules/plans/data';

describe('Offline question answering',()=>{
  it('maps subwords back to source text',()=>{
    const map=new Map([['Maya',8],['Chen',10],['##nai',11],['.',16]]);
    expect(pieces('Chennai',map)).toEqual([{id:10,start:0,end:4},{id:11,start:4,end:7}]);
    const packed=encode(sample,sampleQuestion,map);
    const a=new Float32Array(packed.ids.length),b=new Float32Array(packed.ids.length);
    a[packed.ids.indexOf(10)]=19;b[packed.ids.indexOf(11)]=16;
    expect(decode(packed,a,b)).toMatchObject({text:'Chennai',passage:1});
    expect(decode(packed,b,new Float32Array(1))).toBeNull();
  });
  it('abstains when the question is unrelated and limits short follow-ups',()=>{
    expect(selectContext(sample,'Who invented the telescope?')).toEqual([]);
    expect(followUp('Where was she?',{question:'Maya?',passage:'Maya studies in Chennai.',answer:'Maya'})).toBe('Maya studies in Chennai.');
  });
  it('strips undeclared fields, expires saved threads and bounds retained turns',()=>{
    const thread={id:'abc',title:'History',source:'A book',updated:1000,until:3000,token:'test',turns:Array(20).fill({answer:'yes',question:'written?',passage:'a book'})};
    expect(safeThreads([thread],2000)[0].turns.length).toBe(16);
    expect(safeThreads([thread],2000)[0]).not.toHaveProperty('token');
    expect(safeThreads([thread],3000)).toEqual([]);
    expect(safeThreads([{...thread,source:'my passcode'}],2000)).toEqual([]);
    expect(safeThreads([{...thread,id:'546b5282-a42c-4034-a243-123456789012'}],2000)).toHaveLength(1);
    expect(safeThreads([{...thread,updated:1e15,until:1e15+10000}],2000)).toHaveLength(0);
  });
});
describe('Routines and appointments',()=>{
  it('blocks sensitive information, unreviewed drafts, duplicate names and unsafe steps',()=>{
    expect(safePlan(preset.commands)?.length).toBe(3);
    expect(routelist([preset,preset])).toEqual([preset]);
    for(const cmd of ['sms trusted contact HI','battery then call trusted contact','open UPI','set volume to 98%','search for test','battery then do not start a timer'])expect(safePlan(cmd),cmd).toBeNull();
    expect(safePlan('time then open YouTube')?.[1]?.kind).toBe('app');
  });
  it('requires an explicit ISO date and time and checks impossible local dates',()=>{
    expect(parseAppointment('2028-04-10 at 7:15 pm')).toEqual({date:'2028-04-10',clock:'19:15'});
    expect(parseAppointment('3 April, 12:05 am')).toEqual({date:'',clock:'00:05'});
    expect(appointmentTime('2029-02-29','12:15')).toBeNull();
    expect(appointmentTime('2028-02-29','24:00')).toBeNull();
    expect(appointmentTime('2028-02-29','12:15')?.getHours()).toBe(12);
  });
  it('extracts only calendar busy times and counts unsupported events',()=>{
    const raw='BEGIN:VCALENDAR\nBEGIN:VEVENT\nSUMMARY:secret title\nDTSTART:20290110T100000Z\nDTEND:20290110T110000Z\nEND:VEVENT\nBEGIN:VEVENT\nDTSTART:20290111\nEND:VEVENT\nEND:VCALENDAR';
    const {times,skipped}=busyTimes(raw);
    expect(times).toHaveLength(1);expect(skipped).toBe(1);
    expect(JSON.stringify(times)).not.toContain('secret');
    expect(conflicts(times,times[0].from-100,times[0].from)).toBe(0);
    expect(conflicts(times,times[0].from,times[0].to)).toBe(1);
    expect(()=>busyTimes('malformed')).toThrow();
  });
  it('keeps no task body and rejects expired or corrupt history',()=>{
    const row={at:100,label:'Calendar',outcome:'Discarded',value:'secret'};
    expect(trimHistory([row,{...row,outcome:'Invented'}],300)).toEqual([{at:100,label:'Calendar',outcome:'Discarded'}]);
    expect(trimHistory([row],9*86400000)).toEqual([]);
    expect(replyDraft('our class','formal')).toContain('our class');
  });
});
