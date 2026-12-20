import {it,expect} from 'vitest';
import {relatedRecord, type Memory} from '../src/modules/scene/memory';

it('does not treat unclear, weak, or corrupted vector scores as a memory',()=>{
  const items = ['keys', 'pencil'].map((note,i):Memory=>({note,id:String(i),objects:[],place:'',vector:[],at:i}));
  for(const scores of [[.52,.51],[.12,.17],[1],[.8,Number.NaN],[Infinity,.2]]){
    expect(relatedRecord(items,scores)).toBeUndefined();
  }
  expect(relatedRecord(items,[.2,.75])).toBe(items[1]);
});
