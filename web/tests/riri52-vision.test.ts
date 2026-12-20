import {afterEach,describe,it,expect,vi} from 'vitest';
import {selectExample,walletPose} from '../src/core/rehearsal';
import {forgetAll, rememberObservation, rememberSpoken, recall, setObservationMemory, observationMemoryEnabled} from '../src/modules/scene/memory';
import {loadItems,writeItems} from '../src/modules/see/items';
import {SceneQuestions} from '../src/modules/see/focus';
import {observe} from '../src/modules/guide/estimate';
import {findTarget,findStepTarget,WORKFLOWS} from '../src/modules/kiosk/kiosk';

afterEach(()=>{selectExample(null);forgetAll();vi.unstubAllGlobals();});
describe('Live camera, scene notes and personal item rehearsal',()=>{
  it('distinguishes an exact button from an instruction and refuses duplicate buttons',()=>{
    const label=(text:string)=>({text,x0:10,x1:200,y0:10,y1:30,confidence:95});
    const instruction=label('Please confirm your details');
    const button=label('Confirm');
    expect(findTarget('confirm',[instruction,button])).toMatchObject({line:button,ambiguous:false});
    expect(findTarget('confirm',[button,button])?.ambiguous).toBe(true);
    expect(findStepTarget(WORKFLOWS[0].steps[2],[button,button])).toBeNull();
  });
  it('follows a bag in two clauses of one spoken note',()=>{
    const saved=rememberSpoken('remember my keys inside my bag and my bag on the sofa');
    const result=recall('Where did I leave my keychain?');
    expect(result.ids).toEqual([saved.id]);
    expect(result.message).toMatch(/keys inside bag.*bag on sofa.*unverified/);
  });
  it('preserves a shared list and a separate second location',()=>{
    rememberSpoken('remember keys and wallet in my bag, and the bag is on the chair');
    for(const item of ['wallet','keys']){
      expect(recall(item).message).toMatch(/in bag.*bag on chair/);
    }
  });
  it('retains the latest location after two moves inside the duplicate window',()=>{
    setObservationMemory(true);
    for(const place of ['Blue desk','Shelf','Blue desk']){
      expect(rememberObservation(['wallet'],place).ok).toBe(true);
      expect(rememberObservation(['wallet'],place).ok).toBe(false);
    }
    expect(recall('Where did you last see my wallet?').message).toContain('Blue desk');
    expect(recall('Last sighting of wallet').message).toContain('Blue desk');
    rememberSpoken('remember I put the wallet in my bag');
    expect(recall('Where did you last see my wallet?').message).toContain('Blue desk');
    expect(recall('Where did I leave the wallet?').message).toContain('bag');
  });
  it('keeps sample notes and item vectors isolated even after switching between samples',()=>{
    const storage=new Map<string,string>();
    vi.stubGlobal('localStorage',{getItem:(k:string)=>storage.get(k), setItem:(k:string,v:string)=>storage.set(k,v),removeItem:(k:string)=>storage.delete(k)});
    const views=Array.from({length:3},(_,n)=>Array(1024).fill(n+1));
    rememberSpoken('remember keys inside my pocket');
    writeItems({keys:views});
    const privateBefore=[...storage];
    selectExample('wallet');
    expect(recall('keys').ids).toEqual([]);
    expect(loadItems()).toEqual({});
    writeItems({wallet:views});setObservationMemory(true);
    rememberObservation(['wallet'],'Blue desk');
    selectExample('clinic');
    expect(recall('wallet').message).toContain('Blue desk');
    expect(loadItems().wallet).toHaveLength(3);
    expect([...storage]).toEqual(privateBefore);
    selectExample(null);
    expect(observationMemoryEnabled()).toBe(false);
    expect(recall('wallet').ids).toEqual([]);
    expect(recall('keys').message).toContain('pocket');
    expect(loadItems().keys).toHaveLength(3);
    selectExample('wallet');
    expect(walletPose()).toBe(0);
    expect(loadItems()).toEqual({});
    expect(recall('wallet').ids).toEqual([]);
  });
  it('chooses the approaching match and supports clock directions in a multi-object scene',()=>{
    const q=new SceneQuestions();
    const box=observe({label:'chair',w:100,h:145,x:240,y:130,score:.75},{width:640,height:480,focal:400,pitchDownRad:null,cameraHeight:1.2},1);
    q.update([box,{...box,closing:true,direction:'right',clock:2}],'camera',500);
    expect(q.answer('Is that chair moving towards me?',550,true)).toMatch(/2 matches.*2 o'clock.*approaching/);
    expect(q.answer('Are the chairs getting closer?',550)).toMatch(/right.*approaching/);
    expect(q.answer("What's approaching me?",550)).toContain('approaching');
    expect(q.answer('Is the chair moving towards me?',1800)).toMatch(/fresh/);
    q.update([],'camera',1850);
    expect(q.answer('Is the chair moving towards me?',1950)).toContain('cannot confirm movement');
  });
});
