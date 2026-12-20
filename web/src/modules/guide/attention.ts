import { Priority, type FeedbackEvent } from '../../core/feedback';
import type { YawState } from '../../core/orientation';
import { nameOf, type Observation } from './estimate';
import { wrap } from './worldModel';

type Basis = 'camera' | 'travel';

/** Ignore nonurgent changes while the camera sweeps and for a short settling
 * interval. Orientation deltas cover phones that omit rotationRate events. */
export class ViewMotion {
  private last?: {at:number; heading:number|null; pitch:number|null};
  private until = -Infinity;
  update(now:number, orientation:YawState, heading:number|null, pitch:number|null) {
    const prior=this.last;
    const dt=prior ? now-prior.at : 0;
    const sweep=prior && heading!==null && prior.heading!==null ? Math.abs(wrap(heading-prior.heading)) : 0;
    const nod=prior && pitch!==null && prior.pitch!==null ? Math.abs(pitch-prior.pitch)*180/Math.PI : 0;
    const shifted=dt>0 && dt<1000 && Math.max(sweep,nod)>Math.max(4,dt*.035);
    if (orientation.turning || !Number.isFinite(orientation.rate) || Math.abs(orientation.rate)>35 || shifted)
      this.until=now+450;
    this.last={at:now,heading,pitch};
    return now<this.until;
  }
}

export type Notice = {
  event:FeedbackEvent;
  subject:string;
  where:string;
  metres?:number;
  stopRange?:number;
  memory?:boolean;
  /** Terrain/visibility cues have already passed an independent sensor gate. */
  environmental?:boolean;
};

type Output = Notice & {started:number; seen:number; basis:Basis};

/**
 * Present one actionable change across the camera and short-term memory.
 * Pin the original wording and distance through jitter, so the shared feedback
 * engine doesn't keep restarting the same speech, haptics and tones.
 */
export class HazardAttention {
  private active?:Output;
  private candidate?:{key:string; since:number; last:number};
  private side?:{where:string; since:number};
  private history=new Map<string,Output>();
  private nextWarning=-Infinity;
  private leavingSince?:number;

  update(notice:Notice|null, now:number, basis:Basis, turning:boolean):FeedbackEvent[] {
    const active=this.active;
    const urgent=notice?.event.priority===Priority.DANGER;
    const priorStop=active?.event.priority===Priority.DANGER;
    for (const [key,value] of this.history) if(now-value.seen>6500) this.history.delete(key);
    if (notice && urgent) {
      this.candidate=undefined;
      this.leavingSince=undefined;
      // One uninterrupted hazard, even when the detector hands off to
      // short-term memory. New dangers and a lost bearing still preempt.
      if (active && priorStop && active.subject===notice.subject && active.basis===basis &&
          now-active.seen<=1500) {
        active.seen=now;
        active.memory=notice.memory;
        if(active.where===notice.where){
          this.side=undefined;
          return [active.event];
        }
        // Without a heading, memory has no direction. A single missed
        // detection must not toggle the spoken cue to unknown and back.
        // Only retain the last live bearing briefly while the phone is still.
        const lost=notice.memory&&notice.where==='unknown'&&!turning;
        if(lost || (active.where!=='unknown'&&notice.where!=='unknown'&&
            (active.where==='ahead'||notice.where==='ahead'))){
          if (this.side?.where!==notice.where) this.side={where:notice.where,since:now};
          if (now-this.side.since<(lost?360:turning?300:200)) return [active.event];
        }
      }
      this.side=undefined;
      this.active={...notice,started:now,seen:now,basis};
      this.nextWarning=now+1400;
      return [notice.event];
    }
    this.side=undefined;
    // Release with a margin on the way out only. Walking bob and detection
    // noise near the boundary should not create a sequence of new STOPs.
    // Bound every hold, including when the obstacle is no longer seen.
    if (active && priorStop && active.basis===basis) {
      const elapsed=now-active.seen;
      const tracked=notice && notice.subject===active.subject && notice.metres!==undefined &&
        notice.stopRange!==undefined && notice.where===active.where;
      if(tracked && notice.metres! <= notice.stopRange!+.24){
        this.leavingSince=undefined;
        if(elapsed<1300)return [active.event];
      }else if(tracked){
        this.leavingSince??=now;
        if(elapsed<750 && now-this.leavingSince<340)return [active.event];
      }else{
        this.leavingSince=undefined;
        if(elapsed<(active.memory?200:turning?420:750))return [active.event];
      }
    }
    this.leavingSince=undefined;
    if (priorStop) this.nextWarning=Math.max(this.nextWarning,now+1100);
    if (!notice || turning) {
      this.candidate=undefined;
      if (!turning && active && !priorStop && active.basis===basis && now-active.seen<500 && now-active.started<3800)
        return [active.event];
      this.active=undefined;
      return [];
    }

    const key=notice.subject+'-'+notice.where+'-'+basis;
    const old=this.history.get(key);
    if (old) old.seen=now;
    const nearer=old?.metres!==undefined && notice.metres!==undefined && old.metres-notice.metres>=.75;
    if (old && !nearer && old===active && now-old.started<3800) {
      this.candidate=undefined;
      return [old.event];
    }
    if (this.candidate?.key!==key || now-this.candidate.last>700)
      this.candidate={key,since:now,last:now};
    this.candidate.last=now;
    const ready=notice.environmental || now-this.candidate.since>=330;
    if (ready && (!old || nearer) && (notice.environmental || now>=this.nextWarning)) {
      this.active={...notice,started:now,seen:now,basis};
      this.history.set(key,this.active);
      this.nextWarning=now+2800;
      this.candidate=undefined;
      return [notice.event];
    }
    if (active && !priorStop && active.basis===basis && now-active.seen<500 && now-active.started<3800)
      return [active.event];
    this.active=undefined;
    return [];
  }
}

/** Only recurring labels and directions may enter the reasoning context,
 * automatic scene narration and opt-in scene history. Explicit Describe can
 * still inspect current detections, including those outside warning range. */
export class StableScene {
  private seen=new Map<string,{first:number;last:number;hits:number}>();
  private basis?:Basis;
  update(objects:Observation[],now:number,basis:Basis,moving:boolean):Observation[] {
    if (this.basis!==basis || moving) this.seen.clear();
    this.basis=basis;
    if (moving) return [];
    for (const [key,value] of this.seen) if (now-value.last>550) this.seen.delete(key);
    const stable:Observation[]=[];
    const used=new Set<string>();
    for (const o of [...objects].sort((a,b)=>(a.metres??99)-(b.metres??99))) {
      if (o.score<.5) continue;
      const key=o.label+'-'+o.direction;
      if (used.has(key)) continue;
      used.add(key);
      const track=this.seen.get(key) ?? {first:now,last:now,hits:0};
      track.last=now;track.hits++;
      this.seen.set(key,track);
      if (track.hits>=3 && now-track.first>=520) stable.push(o);
    }
    return stable;
  }
}

export function sceneContext(objects:Observation[]) {
  return objects.slice(0,5).map(o=>nameOf(o.label)+' '+o.direction+(o.closing?', possibly approaching':'')).join('. ');
}
