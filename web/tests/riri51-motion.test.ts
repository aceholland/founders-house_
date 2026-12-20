import { describe, expect, it } from 'vitest';
import { Priority } from '../src/core/feedback';
import { observe, sizeDistance } from '../src/modules/guide/estimate';
import { ClosingTracker } from '../src/modules/guide/tracker';
import { WorldModel } from '../src/modules/guide/worldModel';

const camera = { width:640, height:480, focal:400, cameraHeight:1.2, pitchDownRad:null };
const chair = { label:'chair', x:270, y:60, h:360, w:100, score:.9 };
const car = { label:'car', cameraBearingDeg:0, inPath:true, score:.95 };

describe('Riri 5.1 camera range', () => {
  it.each(['person','chair','car','bus'])('rejects an implausibly near floor reading for a small %s during a tilt', label => {
    const box = { ...chair, label, x:309, y:204, w:22, h:73 };
    for (const deg of [34,37,34,37]) {
      const obs = observe(box, { ...camera, pitchDownRad:deg*Math.PI/180 }, 1);
      expect(obs.metres).toBeNull();
    }
  });

  it('does not infer a distance jump as a stationary box crosses the bottom edge', () => {
    const values = [110,113,115,120].map(y => observe({ ...chair,y },camera,1).metres);
    expect(values).toEqual([1,1,1,1]);
    expect(sizeDistance({ ...chair,y:115 }, camera)?.clipped).toBe(true);
  });

  it('retains near size evidence when the ground estimate is much farther away', () => {
    for (const y of [0,60]) {
      const obs = observe({ ...chair,y },{ ...camera,pitchDownRad:0 },1);
      expect(obs.metres).toBeCloseTo(1);
    }
  });

  it('does not create precise distances for geometry outside the image', () => {
    for (const fields of [{ x:800 },{ y:-400 },{ h:4 },{ w:0 }]) {
      expect(observe({ ...chair,...fields },{ ...camera,pitchDownRad:.7 },1).metres).toBeNull();
    }
  });
});

describe('Riri 5.1 motion replays', () => {
  it('rejects a single size jump and resets history at a clipped sample', () => {
    const tracker = new ClosingTracker();
    const box = { label:'car', left:10,top:10,right:210,bottom:310 };
    const replay = [3,3,3,3,2.42,2.42,2.42,NaN,2.1,1.8,1.5];
    replay.forEach((z,i) => expect(tracker.update([{box,z}], i*100)).toEqual([null]));
  });

  it('does not treat one detector resize after a steady sequence as a car approaching', () => {
    const w = new WorldModel();
    [200,200,200,200,220].forEach((h,i) => w.update([{...car,metres:600/h,apparentHeight:h}],0,i*100));
    expect(w.all()[0].closing).toBe(0);
    w.update([],60,500);
    expect(w.memoryAlert(60,500,0)?.priority).not.toBe(Priority.DANGER);
  });

  it.each([{clipped:true},{turning:true}])('ignores expansion from unstable frames (%o)', unstable => {
    const w = new WorldModel();
    w.update([{...car,metres:6,apparentHeight:100}],0,0);
    w.update([{...car,...unstable,metres:4,apparentHeight:150}],0,250);
    w.update([],60,500);
    expect(w.memoryAlert(60,500,0)).toBeNull();
  });

  it('keeps the same pedestrian collision threshold through a dropped frame', () => {
    const w = new WorldModel();
    [3.2,3].forEach((metres,i) => w.update([{...car,label:'person',metres,closing:1}],0,i*150));
    w.update([],0,250);
    expect(w.memoryAlert(0,250,0)).toBeNull();
  });

  it('never escalates solely because a prediction aged after losing sight of the car', () => {
    const w = new WorldModel();
    [10,9.7].forEach((metres,i) => w.update([{...car,metres,closing:2}],0,i*150));
    w.update([],30,1950);
    expect(w.memoryAlert(30,1950,0)?.priority).not.toBe(Priority.DANGER);
    w.update([],30,3650);
    expect(w.memoryAlert(30,3650,0)).toBeNull();
  });
});
