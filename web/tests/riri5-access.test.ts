import {describe,expect,it} from 'vitest';
import { Priority, type FeedbackEvent } from '../src/core/feedback';
import { SoundAlerts, SoundFocus } from '../src/modules/sound/alerts';
import { CaptionGate } from '../src/modules/sign/conversation';
import { PersonalFit, saneSample, type Sample } from '../src/modules/control/calibration';
import { GestureGate } from '../src/modules/control/engine';
import { nextReport, queueObservation, type Suggestion } from '../src/modules/routes/awareness';
import { RouteCueGate, routeGuidance } from '../src/modules/routes/steer';
import { type Pin } from '../src/modules/routes/pins';

describe('Riri 5 hearing',()=>{
  const sound=(key:string,risk:number,priority=Priority.DANGER):FeedbackEvent=>({key,message:key,risk,priority,haptic:'horn'});
  it('keeps an overlapping horn and siren from swapping every inference',()=>{
    const gate=new SoundFocus();
    expect(gate.choose([sound('horn',.72)],100)[0].key).toBe('horn');
    expect(gate.choose([sound('horn',.99),sound('siren',.85)],500)[0].key).toBe('siren');
    for(let n=1;n<=12;n++){
      const events=[sound('horn',n%2?.81:.99),sound('siren',n%2?.99:.81)];
      expect(gate.choose(events,500+n*450)[0].key).toBe('siren');
    }
  });
  it('silences only the acknowledged episode and immediately allows a new danger',()=>{
    const gate=new SoundFocus();
    const knocking=sound('knock',.87,Priority.INFO);
    const horn=sound('horn',.81);
    gate.choose([knocking],0);
    expect(gate.choose([knocking,horn],1)[0]).toBe(horn);
    gate.dismiss('horn',3);
    expect(gate.choose([knocking,horn],4)).toEqual([knocking]);
    expect(gate.choose([horn,sound('siren',.78)],5)[0].key).toBe('siren');
    expect(gate.choose([horn],5003)[0].key).toBe('horn');
    gate.dismiss('horn',6000);
    gate.choose([],6050);
    expect(gate.choose([horn],6100)).toEqual([horn]);
  });
  it('prevents stale windows and changes only the selected threshold',()=>{
    const s=new SoundAlerts();
    const frame={Siren:.80};
    expect(s.classify(frame,.5,0)).toEqual([]);
    expect(s.classify(frame,.5,0)).toEqual([]);
    expect(s.classify(frame,.5,2600)).toEqual([]);
    expect(s.classify(frame,.5,3200)[0].key).toBe('siren');
    expect(s.classify(frame,.5,3300,'home')).toEqual([]);
    expect(s.classify(frame,.5,3700)).toEqual([]);
    s.reset();
    const result=s.classify({Doorbell:.53,Knock:.42},.5,100,'home',{doorbell:0});
    expect(result.map(e=>e.key)).toEqual(['knock']);
  });
  it('drops only immediate repeated final captions and resets across sessions',()=>{
    const gate=new CaptionGate();
    expect(gate.accept('Hello, Asha.',100)).toBe(true);
    expect(gate.accept('hello,   ASHA!',500)).toBe(false);
    expect(gate.accept('Hello, Anita',690)).toBe(true);
    expect(gate.accept('Hello, Anita',2020)).toBe(true);
    expect(gate.accept('नमस्ते।',2400)).toBe(true);
    expect(gate.accept('नमस्ते',2750)).toBe(false);
    gate.reset();expect(gate.accept('नमस्ते',2800)).toBe(true);
  });
});

describe('Local head pointer calibration',()=>{
  const base:Sample={x:.5,y:.5,values:{smile:.1,brows:.05,mouth:.02}};
  function hold(fit:PersonalFit,s:Sample,start:number){
    for(let i=0;i<=7;i++)fit.update(s,start+i*100);
  }
  it('a gesture held over a screen change must return to neutral to trigger again',()=>{
    const gate=new GestureGate();
    expect(gate.update(.8,.5,300,100)).toBe(false);
    expect(gate.update(.8,.5,300,450)).toBe(true);
    gate.reset(true);
    expect(gate.update(.8,.5,300,500)).toBe(false);
    expect(gate.update(.8,.5,300,1300)).toBe(false);
    expect(gate.update(.1,.5,300,1400)).toBe(false);
    expect(gate.update(.8,.5,300,1450)).toBe(false);
    expect(gate.update(.8,.5,300,1800)).toBe(true);
  });
  it('waits for a stable neutral pose and refuses jumps, missing data and stale holds',()=>{
    const fit=new PersonalFit();
    fit.skip();
    expect(fit.view.index).toBe(0);
    for(let i=0;i<10;i++)fit.update({...base,x:i%2?.5:.7},i*100);
    expect(fit.neutral).toBeNull();
    expect(saneSample({...base,x:NaN})).toBe(false);
    fit.update(base,4000);
    fit.update({...base,x:NaN},4050);
    expect(fit.view.progress).toBe(0);
    hold(fit,base,5000);
    expect(fit.view.target).toBe('smile');
    fit.update({...base,values:{...base.values,smile:.89}},6000);
    hold(fit,base,6100);
    expect(fit.view.target).toBe('smile');
  });
  it('learns deliberate movements, honours skip, and stores only per-side gains and thresholds in the fit',()=>{
    const fit=new PersonalFit();
    hold(fit,base,0);
    hold(fit,{...base,values:{...base.values,smile:.8}},1000);
    fit.skip();
    hold(fit,{...base,values:{...base.values,mouth:.38}},2000);
    expect(fit.view.learned).toEqual(['centre','smile','mouth']);
    hold(fit,{...base,x:.4},3000);
    expect(fit.view.target).toBe('left');
    hold(fit,{...base,x:.63},4000);
    hold(fit,{...base,x:.44},5000);
    expect(fit.done).toBe(true);
    expect(fit.fit.thresholds.brows).toBeUndefined();
    expect(fit.fit.thresholds.smile!).toBeGreaterThan(fit.fit.thresholds.mouth!);
    expect(fit.fit.left!).toBeLessThan(fit.fit.right!);
    expect(fit.fit.right).toBe(7);
    expect(Object.keys(fit.fit)).toEqual(['thresholds','left','right']);
  });
});

describe('Riri 5 mobility',()=>{
  const now=6000;
  const fix={lat:.0005,lon:0,at:now,accuracy:2,heading:null,speed:0};
  const path=[{lat:0,lon:0},{lat:.002,lon:0}];
  const guide=(bearing:number)=>routeGuidance(fix,path,bearing,now);
  it('waits for consistent turn cues and immediately withdraws stale or contradictory directions',()=>{
    const gate=new RouteCueGate();
    expect(gate.update(guide(44),0).event).toBeNull();
    expect(gate.update(guide(44),700).event?.haptic).toBe('turnLeft');
    expect(gate.update(guide(46),1300).cue?.word).toBe('bear left');
    expect(gate.update(guide(315),1500).event).toBeNull();
    expect(gate.update(guide(44),1800).event).toBeNull();
    expect(gate.update(guide(315),2300).event).toBeNull();
    expect(gate.update(guide(315),3000).event?.haptic).toBe('turnRight');
    expect(gate.update(routeGuidance(null,path,90,now),3100).status).toBe('unavailable');
    expect(gate.update(guide(315),3400).event).toBeNull();
  });
  it('only reports fresh hazards on the route, nearest first',()=>{
    const pin=(id:string,lat:number,lon=0):Pin=>({id,lat,lon,kind:'bump',source:'manual',created:0,lastConfirmed:now,confirmations:['rider']});
    const pins=[pin('behind',.00039),pin('corner',.00051,.00015),pin('far',.00065),pin('near',.00056),{...pin('old',.00051),lastConfirmed:-1e11}];
    expect(nextReport(fix,path,pins,new Set(),now)?.pin.id).toBe('near');
    expect(nextReport(fix,path,pins,new Set(['near']),now)?.pin.id).toBe('far');
    expect(nextReport(fix,path,pins,new Set(['near','far']),now)).toBeUndefined();
  });
  it('bounds ride drafts, clusters repeats, preserves manual review and drops nonessential sensor metadata',()=>{
    const item:Suggestion={kind:'bump',source:'wheelchair',at:fix};
    const q=queueObservation([],item);
    expect(q[0].at).toEqual({lat:fix.lat,lon:0});
    expect(queueObservation(q,{...item,at:{lat:fix.lat+.00001,lon:0}})).toBe(q);
    let rows=queueObservation(q,{...item,source:'manual'});
    expect(rows[0].source).toBe('manual');
    for(let i=1;i<50;i++)rows=queueObservation(rows,{...item,at:{lat:i/1000,lon:0}});
    expect(rows).toHaveLength(13);
  });
});
