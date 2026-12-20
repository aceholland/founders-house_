/** Session-local calibration for the in-app pointer. We retain only movement
 * ranges and thresholds. Landmarks and video are never written to storage. */
export type GestureName='smile'|'brows'|'mouth';
export type Scores=Record<GestureName,number>;
export type Sample={x:number;y:number;values:Scores};
export type Fit={thresholds:Partial<Scores>;left?:number;right?:number};
const steps=['centre','smile','brows','mouth','left','right'] as const;
type Target=typeof steps[number];
const prompts:Record<Target,string>={
  centre:'Relax your face and look straight ahead.',
  smile:'Smile comfortably and hold.',
  brows:'Raise your eyebrows and hold.',
  mouth:'Open your mouth slightly and hold.',
  left:'Turn a little to your left and hold.',
  right:'Turn a little to your right and hold.'
};
export type CalibrationView={index:number;target:Target;prompt:string;progress:number;learned:string[];count:number};
function median(arr:number[]){
  const a=[...arr].sort((l,r)=>l-r);
  return a[Math.floor(a.length/2)];
}
export function saneSample(s:Sample){
  return [s.x,s.y,s.values.smile,s.values.brows,s.values.mouth].every(n=>Number.isFinite(n)&&n>=0&&n<=1);
}

export class PersonalFit {
  readonly fit:Fit={thresholds:{}};
  neutral:Sample|null=null;
  private samples:Sample[]=[];
  private start=0;
  private last=-Infinity;
  private index=0;
  private learned:string[]=[];
  get done(){return this.index>=steps.length;}
  get view():CalibrationView{
    const target=steps[this.index];
    return {index:this.index,target,prompt:prompts[target],progress:this.samples.length?Math.min(1,(this.last-this.start)/650):0,
      learned:this.learned.slice(),count:steps.length};
  }
  interrupt(){this.samples=[];this.last=-Infinity;}
  skip(){
    if(this.done||!this.neutral)return;
    this.index++;
    this.interrupt();
  }
  update(value:Sample,now:number){
    if(this.done)return;
    if(!saneSample(value)||!Number.isFinite(now)){this.interrupt();return;}
    if(now<=this.last||now-this.last>350)this.interrupt();
    const target=steps[this.index],n=this.neutral;
    if(target==='centre'){
      const first=this.samples[0];
      if(first&&Math.hypot(value.x-first.x,value.y-first.y)>.025)this.interrupt();
    }else if(n){
      if(target==='left'||target==='right'){
        // Front-facing camera is mirrored on the display.
        const movement=(value.x-n.x)*(target==='left'?1:-1);
        if(movement<.04){this.interrupt();return;}
      }else if(value.values[target]-n.values[target]<.18){
        this.interrupt();return;
      }
    }
    if(!this.samples.length)this.start=now;
    this.samples.push(value);
    this.last=now;
    if(now-this.start<650||this.samples.length<5)return;
    const x=median(this.samples.map(s=>s.x));
    const score=(key:GestureName)=>median(this.samples.map(s=>s.values[key]));
    if(target==='centre'){
      this.neutral={x,y:median(this.samples.map(s=>s.y)),values:{smile:score('smile'),brows:score('brows'),mouth:score('mouth')}};
    }else if(n){
      if(target==='left'||target==='right'){
        this.fit[target]=Math.max(2,Math.min(7,.45/Math.abs(x-n.x)));
      }else{
        const range=score(target)-n.values[target];
        this.fit.thresholds[target]=Math.max(.15,Math.min(.8,.62*range+.2*n.values[target]));
      }
    }
    this.learned.push(target);
    this.index++;
    this.interrupt();
  }
}
