import {it,expect} from 'vitest';
import {closest,MatchGate,similarity,itemName} from '../src/modules/see/items';
const vec=(i:number)=>Array.from({length:1024},(_,j)=>Number(i===j));
it('requires two agreeing views and a clear margin',()=>{
  const v=vec(3),w=vec(8);
  expect(closest(v,{keys:[v,w,w]})).toBeUndefined();
  expect(closest(v,{keys:[v,w,v]})).toBe('keys');
  expect(closest(v,{keys:[v,w,v],wallet:[v,v,v]})).toBeUndefined();
  expect(closest(v,{wallet:[w,w,w]})).toBeUndefined();
  expect(similarity([],[])).toBe(0);
  expect(similarity([NaN],w)).toBe(0);
});
it('rejects untrusted labels, flicker, stale matches and results after reset',()=>{
  expect(itemName('my keys')).toBe('keys');expect(itemName('bank card')).toBeUndefined();
  const gate=new MatchGate();
  expect(gate.update('keys',10)).toBeUndefined();
  expect(gate.update('wallet',1000)).toBeUndefined();
  expect(gate.update('wallet',2000)).toBe('wallet');
  expect(gate.update('wallet',6000)).toBeUndefined();
  gate.reset();expect(gate.update('wallet',7000)).toBeUndefined();
});
