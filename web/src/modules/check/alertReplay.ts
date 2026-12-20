import { FeedbackEngine, Priority } from '../../core/feedback';
import { WalkVision, type WalkFrame } from '../guide/walkVision';

type Scenario = {
  name:string;
  frames:number;
  distance:(frame:number)=>number|null;
  turning?:boolean;
  tiltTest?:boolean;
  noHeading?:boolean;
  warnings:number;
  stops:number;
  /** Latest acceptable first stop frame, zero for an immediate danger. */
  byFrame?:number;
};

const scenarios:Scenario[]=[
  {name:'Distant person',frames:60,distance:i=>8+(i%3)*.15,warnings:0,stops:0},
  {name:'Nearby person for 15 seconds',frames:150,distance:i=>i%10===8?null:i%3===0?2.36:1.98,warnings:1,stops:0},
  {name:'Turning past a person',frames:12,distance:()=>2.2,turning:true,warnings:0,stops:0},
  {name:'Person approaching',frames:32,distance:i=>8-i*.2,warnings:0,stops:1,byFrame:30},
  {name:'Immediate obstacle during a turn',frames:10,distance:()=>1.1,turning:true,warnings:0,stops:1,byFrame:0},
  {name:'Phone tilt with a distant person',frames:80,distance:()=>9.04,tiltTest:true,warnings:0,stops:0},
  {name:'One obstacle near the STOP boundary',frames:120,distance:i=>i%10<2?1.37:1.49,warnings:0,stops:1,byFrame:0},
  {name:'Obstacle leaves and returns',frames:50,distance:i=>i<8||i>=40?1.1:null,warnings:0,stops:2,byFrame:0},
  {name:'Dropped detections without a heading',frames:96,distance:i=>i%4===3?null:1.18,noHeading:true,warnings:0,stops:1,byFrame:0}
];

export type ReplayResult = {
  name:string; pass:boolean; warnings:number; stops:number;
  expectedWarnings:number; expectedStops:number; firstStopMs:number|null;
};

function sample(distance:number|null,index:number,turning:boolean):WalkFrame {
  const height=distance===null ? 0 : 400*1.65/distance;
  const width=height*.29;
  return {
    now:index*100,wallTime:index*100,
    camera:{width:640,height:480,focal:400,pitchDownRad:null,cameraHeight:1.2},
    compass:null,fix:null,clearance:1,sensitivity:.5,wheels:false,
    yaw:{yaw:turning?index*10:0,rate:turning?100:0,turning},
    boxes:distance===null ? [] : [
      {label:'person',score:.88,x:320-width/2,y:240-height/2,w:width,h:height}
    ]
  };
}

/** Feed the actual walk pipeline synthetic boxes and headings at 10 Hz.
 * A separate feedback instance counts output transitions. It has no path
 * to speech, vibration, application alerts, sensors or session memory. */
export function replayAlerts():ReplayResult[] {
  return scenarios.map(s=>{
    const walk=new WalkVision();
    let warnings=0,stops=0,firstStop:number|undefined;
    let index=0;
    const counter=new FeedbackEngine([{
      show(event) {
        if(event.priority===Priority.WARNING) warnings++;
        if(event.priority===Priority.DANGER && event.haptic==='stop'){
          stops++;
          firstStop??=index;
        }
      },
      clear(){}
    }]);
    for(;index<s.frames;index++){
      const frame=sample(s.distance(index),index,!!s.turning);
      if(s.noHeading){frame.yaw.yaw=null;frame.now=frame.wallTime=index*125;}
      if(s.tiltTest){
        frame.camera.pitchDownRad=(index%20<10?34:37)*Math.PI/180;
        frame.boxes=[{label:'person',x:309,y:204,w:22,h:73,score:.89}];
      }
      counter.replace('replay',walk.update(frame).cues);
    }
    const onTime=s.byFrame===undefined || (firstStop!==undefined && firstStop<=s.byFrame);
    return {
      name:s.name,warnings,stops,
      expectedWarnings:s.warnings,expectedStops:s.stops,
      firstStopMs:firstStop===undefined?null:firstStop*100,
      pass:warnings===s.warnings && stops===s.stops && onTime
    };
  });
}
