import {describe,it,expect,afterEach} from 'vitest';
import {chapters,groups,searchChapters,clipPath} from '../src/modules/tour/chapters';
import {selectExample,isRehearsal,walletPose,nextPose} from '../src/core/rehearsal';
import {getProfile,updateProfile} from '../src/core/profile';
import {readFileSync,statSync} from 'node:fs';

describe('Walkthrough links and narration',()=>{
  it('has an ordered caption and a distinct local audio clip for all 86 scenes',()=>{
    const app=readFileSync('src/App.tsx','utf8');
    expect(chapters.length).toBe(86);
    expect(groups.length).toBe(12);
    expect(new Set(chapters.map(c=>c.id)).size).toBe(86);
    chapters.forEach((step,i)=>{
      expect(step.instruction.length).toBeGreaterThan(19);
      expect(step.voice.length).toBeGreaterThan(20);
      if(i)expect(step.time>chapters[i-1].time).toBe(true);
      const route=step.path.split('?')[0];
      if(route!=='/')expect(app).toContain("'"+route+"':");
      if(step.sample)expect(['/see','/read','/scene','/guide','/kiosk']).toContain(route);
      expect(statSync('public/'+clipPath(i)).size).toBeGreaterThan(10000);
    });
  });
  it('finds chapters by timestamp and by feature independent of word order',()=>{
    expect(searchChapters(' 07:30 ')[0].id).toBe('plan01');
    expect(searchChapters('teach wallet')[0].id).toBe('see05');
    expect(searchChapters('af3329xxxx')).toHaveLength(0);
  });
});
describe('Only an explicit choice enables the practice camera',()=>{
  afterEach(()=>selectExample(null));
  it('returns to the original pose after three views',()=>{
    expect(isRehearsal()).toBe(false);
    selectExample('wallet');
    const positions=[walletPose()];
    for(let i=0;i<3;i++){nextPose();positions.push(walletPose());}
    expect(positions).toEqual([0,1,-1,0]);
  });
  it('never replaces live camera calibration with an exercise',()=>{
    const p=getProfile();
    selectExample('room');
    updateProfile({sensitivity:.16,readSteadyPrint:!p.readSteadyPrint,focalScale:1.4});
    expect(getProfile().sensitivity).toBe(.16);
    selectExample(null);
    expect(getProfile().sensitivity).toBe(p.sensitivity);
    expect(getProfile().readSteadyPrint).toBe(p.readSteadyPrint);
    expect(getProfile().focalScale).toBe(p.focalScale);
  });
});
