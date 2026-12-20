import {describe,expect,it} from 'vitest';
import {resampleWindow,modelFrames} from '../src/modules/sound/window';
import {schoolMap,rehearsalReport} from '../src/modules/routes/school';
import {buildGraph,astar,surfaceReview} from '../src/modules/routes/graph';
import {AIDS} from '../src/core/profile';
import {vocabularyIndex} from '../src/modules/sign/vocabulary';
import {matchingTerms} from '../src/modules/sign/words';
import {exportPins} from '../src/modules/routes/pins';

describe('Sound analysis on common input devices',()=>{
  it.each([16000,44100,48000,96000])('keeps the full window at %i Hz',rate=>{
    const count=Math.round(rate*.975),input=new Float32Array(count).fill(.5);
    const output=new Float32Array(modelFrames);
    expect(resampleWindow(input,output)).toBe(output);
    expect(output.every(x=>x===.5)).toBe(true);
    input.fill(0);input[0]=1;input[count-1]=-1;
    resampleWindow(input,output);
    expect(output[0]).toBeCloseTo(modelFrames/count,5);
    expect(output[modelFrames-1]).toBeCloseTo(-modelFrames/count,5);
  });
  it('keeps microphone input intact while filtering the 48 kHz signal',()=>{
    const input=Float32Array.of(.9,-.9,0,.6,.6,.6);
    expect([...resampleWindow(input,new Float32Array(2))]).toEqual([0,Math.fround(.6)]);
    expect(input[0]).toBeCloseTo(.9);
  });
});
describe('Practice school route',()=>{
  it('uses the wheelchair graph and keeps reports out of live exports',()=>{
    const before=exportPins(),osm=schoolMap();
    const route=astar(buildGraph(osm,AIDS.find(a=>a.id==='manual')!,[],85),'1','2');
    expect(route).not.toBeNull();
    expect(surfaceReview(route!)).toMatch(/asphalt|paving|surface/i);
    expect(osm.nodes.get('1')?.tags.name).toBe('Garden gate');
    const pin=rehearsalReport([],'rough',osm.nodes.get('1')!);
    expect(pin).toHaveLength(1);
    expect(rehearsalReport(pin,'rough',osm.nodes.get('1')!)).toHaveLength(1);
    expect(exportPins()).toEqual(before);
    expect(pin[0].confirmations).toEqual(['practice']);
  });
});
describe('Bilingual sign vocabulary',()=>{
  it('maps a Hindi word to the same signer clip without replacing the speaker’s text',()=>{
    const entries=vocabularyIndex([],[{label:'doctor',url:'local',file:'doctor.mp4'}],[]);
    expect(matchingTerms('डॉक्टर doctor',entries).map(x=>x.label)).toEqual(['doctor','doctor']);
  });
});
