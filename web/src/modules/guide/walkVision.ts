import { FeedbackEvent, Priority } from '../../core/feedback';
import { guidanceFix, travelCourse, validBearing } from '../../core/heading';
import type { YawState } from '../../core/orientation';
import type { Fix } from '../../core/sensors';
import { Box, CameraModel, clockOf, directionOf, OBSTACLE_WEIGHT, Observation, observe, sizeDistance } from './estimate';
import { GuideRisk, riskScore, stopRangeFor } from './risk';
import { ClosingTracker } from './tracker';
import { WorldModel, wrap } from './worldModel';
import { DepthSession, DepthStatus } from './depth';
import { HazardAttention, type Notice, StableScene, ViewMotion } from './attention';
import { limitedVisibility } from './warnings';

/**
 * Reproject both edges of the observed box into the direction of motion.
 * The original range estimates are optical depth. Rotate the cross-section
 * before checking the travel corridor, retaining the conservative range for
 * risk. Reversing the camera must never turn a rear bearing into "ahead".
 */
export function travelObservation(o: Observation, camera: CameraModel, clearance: number, offsetDeg: number | null): Observation {
  if (offsetDeg === null || !Number.isFinite(offsetDeg)) return o;
  const radians = Math.PI / 180;
  const rotation = offsetDeg * radians;
  const bearingRad = wrap(o.bearingRad / radians + offsetDeg) * radians;
  const sin = Math.sin(rotation), cos = Math.cos(rotation);
  const depth = o.metres;
  let inPath = Math.abs(bearingRad) < .35;
  if (depth !== null) {
    const x0 = (o.box.x - camera.width / 2) * depth / camera.focal;
    const x1 = x0 + o.box.w * depth / camera.focal;
    const left = cos * x0 + sin * depth, right = cos * x1 + sin * depth;
    const forward = Math.max(cos * depth - sin * x0, cos * depth - sin * x1);
    inPath = forward > 0 && Math.min(left, right) < clearance / 2 && Math.max(left, right) > -clearance / 2;
  }
  const direction = inPath && Math.abs(bearingRad) < .35 ? 'ahead' : directionOf(bearingRad);
  const pan = direction === 'ahead' || direction === 'behind' ? 0 : Math.max(-1, Math.min(1, bearingRad / .6));
  return { ...o, bearingRad, direction, clock: clockOf(bearingRad), pan, inPath };
}

export interface WalkFrame {
  video?: HTMLVideoElement;
  boxes: Box[];
  camera: CameraModel;
  clearance: number;
  sensitivity: number;
  wheels: boolean;
  yaw: YawState;
  compass: number | null;
  fix: Fix | null;
  now: number; // monotonic frame timestamp
  wallTime?: number; // GPS timestamp clock, injectable for tests
  limited?: boolean;
}

export interface WalkResult {
  depth: DepthStatus;
  observations: Observation[];
  stable: Observation[];
  moving: boolean;
  /** Raw camera and remembered candidates for diagnostics. */
  events: FeedbackEvent[];
  /** The only output sent to the shared speech/haptic/caption arbiter. */
  cues: FeedbackEvent[];
  basis: 'travel' | 'camera';
  referenceYaw: number | null;
}

/** One instance per active camera. No input acquisition or feedback side effects. */
export class WalkVision {
  readonly world = new WorldModel();
  readonly risk = new GuideRisk();
  private tracker = new ClosingTracker();
  private depth = new DepthSession();
  private relativeAnchor: number | null = null;
  private motion = new ViewMotion();
  private attention = new HazardAttention();
  private scene = new StableScene();
  private lastFrame = -Infinity;
  private previousBoxes:Observation[]=[];

  reset() {
    this.world.reset(); this.risk.reset(); this.tracker.reset(); this.depth.reset(); this.relativeAnchor = null;
    this.motion=new ViewMotion(); this.attention=new HazardAttention(); this.scene=new StableScene();
    this.lastFrame=-Infinity;this.previousBoxes=[];
  }

  update({ video, boxes, camera, clearance, sensitivity, wheels, yaw, compass, fix, now, limited=false, wallTime = Date.now() }: WalkFrame): WalkResult {
    if (now<this.lastFrame || (Number.isFinite(this.lastFrame) && now-this.lastFrame>7500)) this.reset();
    const gap=now-this.lastFrame;
    this.lastFrame=now;
    const course = travelCourse(fix, wallTime);
    const offset = validBearing(compass) && course !== null ? wrap(compass - course) : null;
    const basis = offset === null ? 'camera' : 'travel';
    const relative = yaw.yaw !== null && Number.isFinite(yaw.yaw) ? yaw.yaw : null;
    if (this.relativeAnchor === null && validBearing(compass) && relative !== null) {
      this.relativeAnchor = wrap(relative - compass);
    }
    const cameraYaw = validBearing(compass) ? wrap(compass + (this.relativeAnchor ?? 0)) : relative;
    // A relative yaw can track successive frames, but is never a north bearing.
    // Keep memory in that frame, rotating only the lookup axis for a GPS course.
    const referenceYaw = cameraYaw === null ? null : wrap(cameraYaw - (offset ?? 0));
    const moving=this.motion.update(now,yaw,cameraYaw,camera.pitchDownRad);
    const raw = boxes.filter(b=>[b.x,b.y,b.w,b.h,b.score].every(Number.isFinite) && b.w>0 && b.h>0 && b.score>=.35)
      .map(box => observe(box, camera, clearance));
    const observations = raw.map(o => travelObservation(o, camera, clearance, offset));
    const obstacles = observations.filter(o => OBSTACLE_WEIGHT[o.label] !== undefined && o.metres !== null);
    // Overlapping boxes during fast turns may be unrelated objects.
    if (moving || limited) this.tracker.reset();
    // Track optical expansion independently of tilt and ground estimates.
    // A changing pitch alone cannot make a fixed-size box approach.
    const sizes=new Map(raw.map(o=>[o.box,sizeDistance(o.box,camera)]));
    const ttcs = this.tracker.update(obstacles.map(o => ({
      box: { label: o.label, left: o.box.x, top: o.box.y, right: o.box.x + o.box.w, bottom: o.box.y + o.box.h },
      z: sizes.get(o.box)?.clipped ? NaN : sizes.get(o.box)?.metres ?? o.metres!
    })), now);
    const rates=new Map<Box,number>();
    obstacles.forEach((o,i)=>{
      const ttc=ttcs[i];
      const size=sizes.get(o.box);
      if(size&&!size.clipped&&!moving&&!limited){
        if(this.tracker.receding(i))o.receding=true;
        if(ttc!==null)o.closing=true;
      }
      if (ttc!==null) {
        rates.set(o.box,o.metres!/ttc);
        if(ttc<=4)o.closing=true;
      } else if (!['car','bus','truck','motorcycle','bicycle','train'].includes(o.label)) rates.set(o.box,0);
    });
    const speed = guidanceFix(fix, wallTime) && fix.speed !== null && Number.isFinite(fix.speed) && fix.speed > 0
      ? fix.speed : wheels ? .8 : 1;
    const stopRange = stopRangeFor(speed, wheels);
    // A weak, isolated classification barely inside the boundary must
    // recur on a different camera frame before either live or remembered
    // output can promote it. Close objects and credible motion bypass this.
    const tentative=new Set<Box>();
    obstacles.forEach((o,i)=>{
      if(o.score>=.50 || !o.inPath || o.metres!>stopRange || o.metres!<=.86*stopRange ||
          o.metres!<.75 || ttcs[i]!==null)return;
      const repeated=gap>0&&gap<=550&&this.previousBoxes.some(prev=>
        prev.label===o.label && Math.abs(prev.bearingRad-o.bearingRad)<.16 &&
        Math.abs(prev.metres!-o.metres!)<.38);
      if(!repeated)tentative.add(o.box);
    });
    this.previousBoxes=obstacles;
    this.world.update(raw.flatMap((o,index) => tentative.has(o.box)?[]:[{
      label: o.label, cameraBearingDeg: o.bearingRad * 180 / Math.PI, metres: o.metres,
      inPath:observations[index].inPath, apparentHeight:o.box.h, clipped:sizes.get(o.box)?.clipped,
      score:o.score, turning:moving||limited, closing:rates.get(o.box)
    }]), cameraYaw, now);
    const current = this.risk.prioritize(obstacles.flatMap((o,i) => tentative.has(o.box)?[]:[{
      label: o.label, direction: o.direction, metres: o.metres!, inPath: o.inPath,
      ttc: ttcs[i], estimated: o.method === 'size', pan: o.pan, score:o.score
    }]), sensitivity, stopRange);
    const events: FeedbackEvent[] = [];
    if (current && (!moving || current.priority === Priority.DANGER)) events.push(current);
    const inViewRisk = events.length && this.risk.top ? riskScore(this.risk.top, stopRange) : 0;
    const memory = this.world.memoryAlert(referenceYaw, now, inViewRisk, stopRange);
    if (memory) events.push(memory);
    // Keep STOP first. Make the fallback explicit to a listener without a screen.
    if (basis === 'camera') {
      for (const event of events) event.message += '. Camera relative.';
    }
    const result = video ? this.depth.update({ video, camera, clearance, wheels, now },
      moving || limited || Math.abs(offset ?? 0) > 25) : this.depth.read(now);
    if (result.event && video) events.push(result.event);
    const top=this.risk.top;
    let notice:Notice|null=current && top ?
      {event:current,subject:top.label,where:top.direction,metres:top.metres,stopRange:top.inPath?stopRange:.5} : null;
    // A disappearing object mustn't alternate between "seen moments ago"
    // and a live reading on each dropped frame. Keep only actual hazards.
    if (memory && (memory.priority===Priority.DANGER || memory.moving) &&
        (!notice || notice.event.priority<Priority.DANGER))
      notice={event:memory,subject:memory.subject,where:memory.where,memory:true};
    if (notice?.event.priority!==Priority.DANGER) {
      const caution=limited ? limitedVisibility : video ? result.event : null;
      if(caution) notice={event:caution,subject:caution.key,where:'ahead',environmental:true};
    }
    const cues=this.attention.update(notice,now,basis,moving);
    const stable=this.scene.update(observations,now,basis,moving||limited);
    return { observations, stable, moving, events, cues, basis, referenceYaw, depth: result.depth };
  }
}
