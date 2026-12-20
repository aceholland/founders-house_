import {describe, expect, it} from 'vitest';
import {FeedbackEngine, Priority, type FeedbackEvent} from '../src/core/feedback';
import {WalkVision, type WalkFrame} from '../src/modules/guide/walkVision';
import {KNOWN_HEIGHT, type Box} from '../src/modules/guide/estimate';

function item(m:number,label='chair',x=320):Box{
  const h=400*KNOWN_HEIGHT[label]/m;
  return {label,score:.89,w:Math.min(120,h*.4),h,x:x-Math.min(60,h*.2),y:240-h/2};
}
function simulation(){
  const walk=new WalkVision(), spoken:FeedbackEvent[]=[];
  const engine=new FeedbackEngine([{show(e){if(e.priority===Priority.DANGER)spoken.push(e);},clear(){}}]);
  const run=(index:number,boxes:Box[],options:Partial<WalkFrame>={})=>{
    const frame=walk.update({
      now:index*125,wallTime:index*125,
      camera:{width:640,height:480,focal:400,pitchDownRad:null,cameraHeight:1.2},
      clearance:1,sensitivity:.5,wheels:false,yaw:{yaw:null,rate:0,turning:false},
      fix:null,compass:null,boxes,...options
    });
    engine.replace('live',frame.cues);
    return engine.current;
  };
  return {run,spoken};
}

describe('Riri 5.1 STOP decisions through the output arbiter',()=>{
  it('keeps one incident across frame misses on a phone with no heading',()=>{
    const {run,spoken}=simulation();
    for(let i=0;i<96;i++){
      expect(run(i,i%4===3?[]:[item(1.18)])?.priority).toBe(Priority.DANGER);
    }
    expect(spoken).toHaveLength(1);
  });
  it('does not oscillate when two similar hazards change detection order',()=>{
    const {run,spoken}=simulation();
    for(let i=0;i<64;i++)run(i,[item(i%2?1.20:1.23),item(i%2?1.23:1.20,'bench')]);
    expect(spoken).toHaveLength(1);
    run(64,[item(1.20),item(.44,'dog')]);
    expect(spoken).toHaveLength(2);
    expect(spoken[1].message).toContain('dog');
  });
  it('rearms after measured clearance without a long cooldown',()=>{
    const {run,spoken}=simulation();
    for(let i=0;i<8;i++)run(i,[item(1.37)]);
    for(let i=8;i<16;i++)run(i,[item(1.79)]);
    expect(run(16,[item(1.27)])?.priority).toBe(Priority.DANGER);
    expect(spoken).toHaveLength(2);
  });
  it('does not block ordinary commands indefinitely after a marginal reading',()=>{
    const {run,spoken}=simulation();
    run(0,[item(1.39)]);
    for(let i=1;i<17;i++)run(i,[item(1.48)]);
    expect(run(17,[item(1.48)])?.priority).not.toBe(Priority.DANGER);
    expect(spoken).toHaveLength(1);
  });
  it('still detects a new, close hazard during a fast camera sweep',()=>{
    const {run,spoken}=simulation();
    for(let i=0;i<8;i++)run(i,[item(4)]);
    run(8,[item(.8,'dog')],{yaw:{yaw:92,rate:115,turning:true}});
    expect(spoken[0]?.message).toMatch(/^STOP.*dog/);
  });
  it('does not let a single low-confidence marginal detection create a phantom stop',()=>{
    const {run,spoken}=simulation();
    run(0,[{...item(1.36),score:.38}]);
    for(let i=1;i<14;i++)run(i,[]);
    expect(spoken).toHaveLength(0);
    for(let i=14;i<17;i++)run(i,[{...item(1.36),score:.38}]);
    expect(spoken).toHaveLength(1);
  });
});
