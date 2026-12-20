import { describe, it, expect } from 'vitest';
import { FeedbackEngine, Priority, type FeedbackEvent } from '../src/core/feedback';
import { groundDistance, observe, type Box } from '../src/modules/guide/estimate';
import { sceneContext } from '../src/modules/guide/attention';
import { WalkVision, type WalkFrame } from '../src/modules/guide/walkVision';
import { SceneNarration, SceneQuestions, SteadyView } from '../src/modules/see/focus';

const camera={width:640,height:480,focal:400,pitchDownRad:null,cameraHeight:1.2};
const still={yaw:0,rate:0,turning:false};
function person(metres:number,x=320):Box {
  const h=400*1.65/metres,w=h*.29;
  return {label:'person',score:.88,x:x-w/2,y:240-h/2,w,h};
}
const frame=(now:number,boxes:Box[],opts:Partial<WalkFrame>={}):WalkFrame=>({
  now,boxes,camera,compass:null,fix:null,yaw:still,clearance:1,sensitivity:.5,wheels:false,...opts
});
function replay() {
  const walk=new WalkVision(),outs:FeedbackEvent[]=[];
  const engine=new FeedbackEngine([{show:e=>outs.push(e),clear:()=>{}}]);
  return {walk,outs,feed:(f:WalkFrame)=>{
    const result=walk.update(f);
    expect(result.cues.length).toBeLessThanOrEqual(1);
    engine.replace('walk',result.cues);
    return result;
  }};
}

describe('Walking and See share one temporal decision per frame',()=>{
  it('keeps distant pedestrians available to Describe without announcing them or converting camera tilt into motion',()=>{
    const {feed,outs}=replay();
    const narration=new SceneNarration();
    let context='';
    for(let i=0;i<120;i++) {
      const pitch=i%20<10?.87:.62;
      const result=feed(frame(i*120,i%10===9 ? [] : [person(9+(i%3)*.35)],{camera:{...camera,pitchDownRad:pitch}}));
      expect(narration.next(result.stable,i*120)).toEqual([]);
      if(result.stable.length)context=sceneContext(result.stable);
    }
    expect(context).toBe('person ahead');
    expect(outs).toEqual([]);
    expect(groundDistance(450,{...camera,pitchDownRad:1.34})).toBeNull();
  });

  it('filters single-frame sightings, off-path passersby and stationary people beyond the near corridor',()=>{
    const {feed,outs}=replay();
    feed(frame(0,[person(2)]));
    for(let i=1;i<=60;i++)feed(frame(i*120,[person(2,550),person(3)]));
    expect(outs).toHaveLength(0);
  });

  it('announces once through 15 seconds of small range jitter and detector misses, then allows re-entry',()=>{
    const {feed,outs}=replay();
    for(let i=0;i<150;i++)feed(frame(i*100,i%10===8?[]:[person(i%3===0 ? 2.36 : 1.98)]));
    expect(outs.map(o=>o.priority)).toEqual([Priority.WARNING]);
    for(let i=150;i<230;i++)feed(frame(i*100,[]));
    for(let i=230;i<238;i++)feed(frame(i*100,[person(2.1)]));
    expect(outs.map(o=>o.priority)).toEqual([Priority.WARNING,Priority.WARNING]);
  });

  it('does not wait on a dwell, warning cooldown or turn before a close STOP',()=>{
    const {feed,outs}=replay();
    for(let i=0;i<6;i++)feed(frame(i*100,[person(2.3)]));
    const close=person(1.1);
    const danger=feed(frame(600,[close],{yaw:{yaw:45,rate:110,turning:true}}));
    expect(danger.cues[0]).toMatchObject({priority:Priority.DANGER,haptic:'stop'});
    expect(outs.map(o=>o.priority)).toEqual([Priority.WARNING,Priority.DANGER]);
    for(let i=7;i<22;i++)feed(frame(i*100,i%4===0?[]:[close],{yaw:{yaw:45,rate:0,turning:false}}));
    expect(outs).toHaveLength(2);
  });

  it('recognizes sustained optical expansion and distinguishes it from a stationary person',()=>{
    const {feed,outs}=replay();
    let closing=false;
    for(let i=0;i<32;i++) {
      const result=feed(frame(i*100,[person(8-i*.2)]));
      closing ||= result.observations[0].closing===true;
    }
    expect(closing).toBe(true);
    expect(outs.some(o=>o.priority===Priority.DANGER && /closing/.test(o.message))).toBe(true);
  });

  it('does not convert a lost side object into STOP when heading is unavailable',()=>{
    const {feed,outs}=replay();
    const side:Box={label:'chair',score:.9,x:575,y:40,w:60,h:300};
    for(let i=0;i<20;i++)feed(frame(i*120,i%3===2?[]:[side],{yaw:{yaw:null,rate:0,turning:false}}));
    expect(outs.filter(o=>o.priority===Priority.DANGER)).toHaveLength(0);
  });

  it('retains a fast closing vehicle when a turn brings a stationary object into view',()=>{
    const {feed}=replay();
    const car:Box={x:240,y:80,w:160,h:100,label:'car',score:.9};
    feed(frame(0,[car]));
    feed(frame(250,[{...car,h:150}]));
    const r=feed(frame(500,[person(4)],{yaw:{yaw:90,rate:130,turning:true}}));
    expect(r.cues[0]).toMatchObject({priority:Priority.DANGER,haptic:'stop'});
    expect(r.cues[0].message).toMatch(/Car approaching/);
    expect(r.stable).toHaveLength(0);
  });

  it('gives one sustained STOP across direction jitter, changing sides after it settles',()=>{
    const {feed,outs}=replay();
    for(let i=0;i<20;i++)feed(frame(i*100,[person(1.1,i%2===0?462:473)]));
    expect(outs).toHaveLength(1);
    expect(outs[0].message).toMatch(/STOP.*ahead/);
    for(let i=20;i<24;i++)feed(frame(i*100,[person(1.1,473)]));
    expect(outs).toHaveLength(2);
    expect(outs[1].message).toMatch(/STOP.*right/);
  });

  it('suppresses narration, saved context and walking chatter during yaw changes without a gyro event',()=>{
    const {feed,outs}=replay();
    for(let i=0;i<8;i++) {
      const result=feed(frame(i*100,[person(2.2)],{yaw:{...still,yaw:i*10}}));
      if(i)expect(result.moving).toBe(true);
      expect(result.stable).toHaveLength(0);
    }
    expect(outs).toHaveLength(0);
    for(let i=8;i<22;i++)feed(frame(i*100,[person(2.2)],{yaw:{...still,yaw:70}}));
    expect(outs).toHaveLength(1);
  });

  it('resets after Stop and uses generic wording for uncertain near detections',()=>{
    const {feed,walk}=replay();
    const result=feed(frame(0,[{...person(1.1),score:.4}]));
    expect(result.cues[0].message).toMatch(/^STOP.*something/);
    walk.reset();
    expect(feed(frame(110,[]))).toMatchObject({cues:[],stable:[]});
  });

  it('invalidates a pending automatic reading on rotation even when the image is uniform',()=>{
    const view=new SteadyView();
    const pixels=new Uint8ClampedArray(32);
    view.update(pixels,0);
    const prior=view.update(pixels,1900);
    expect(prior.ready).toBe(true);
    view.interrupt();
    const after=view.update(pixels,2000);
    expect(after.ready).toBe(false);
    expect(after.revision).toBeGreaterThan(prior.revision);
  });

  it('does not narrate direction jitter, repeated items or unconfirmed obstacles as new scene changes',()=>{
    const narration=new SceneNarration();
    const book=observe({...person(3),label:'book'},camera,1);
    const chair=observe({...person(3),label:'chair'},camera,1);
    expect(narration.next([book,chair],0)).toEqual([book]);
    expect(narration.next([{...book,direction:'right'}],9000)).toEqual([]);
    expect(narration.next([book],18000)).toEqual([]);
    expect(narration.next([book],27000)).toEqual([]);
  });

  it('requires sustained range increase before describing a departure and clears it on a turn',()=>{
    const {feed,outs}=replay();
    const questions=new SceneQuestions();
    for(let i=0;i<=10;i++){
      const view=feed(frame(i*150,[person(3.5+i*.32)]));
      questions.update(view.stable,'camera',i*150);
    }
    expect(questions.answer('What is moving away?',1510)).toMatch(/person.*increasing/);
    expect(questions.answer('Is the person coming towards me?',1510)).toMatch(/increasing/);
    expect(questions.answer('What is approaching?',1510)).toMatch(/cannot confirm/);
    expect(outs).toEqual([]);
    const turn=feed(frame(1700,[person(7)],{yaw:{yaw:40,rate:120,turning:true}}));
    questions.update(turn.stable,'camera',1700);
    expect(questions.answer('What is moving away?',1701)).toMatch(/cannot confirm/);
  });

  it('answers fresh visual follow-ups, avoiding guesses about personal objects or stale frames',()=>{
    const questions=new SceneQuestions();
    const chair=observe({...person(3),label:'chair'},camera,1);
    questions.update([{...chair,closing:true}],'travel',100);
    expect(questions.answer('Where is the chair?',101)).toMatch(/Relative to travel.*chair.*ahead/);
    expect(questions.answer('where is my chair',101)).toBeNull();
    expect(questions.answer('what is getting closer',101)).toMatch(/chair.*possibly approaching/);
    expect(questions.answer('Is the chair getting closer?',101)).toMatch(/possibly approaching/);
    expect(questions.answer('Is a car getting closer?',101)).toMatch(/cannot confirm/);
    expect(questions.answer('where is the chair',1400)).toBeNull();
    questions.update([],'camera',1500);
    expect(questions.answer('what is approaching',1501)).toMatch(/cannot confirm movement/);
  });
});
