import { expect, describe, it } from 'vitest';
import { parseBankCode, canHandoff, purposeOf, singleSpokenAmount } from '../src/modules/see/checkout';
import { safePrint, SteadyView } from '../src/modules/see/focus';
const sample='upi://pay?pa=sample%40invalid&pn=Example%20Store&am=280&cu=INR';
describe('See payment gate',()=>{
  it('binds the recipient and exact amount to a fresh nonce for a short review',()=>{
    const a=parseBankCode(sample,1000)!;
    expect(a.amount).toBe('280.00');
    expect(canHandoff(a,1001)).toBe(true);
    expect(canHandoff(a,121000)).toBe(false);
    expect(canHandoff(a,999)).toBe(false);
    expect(purposeOf(a)).not.toEqual(purposeOf({...a,pa:'other@invalid'}));
    expect(purposeOf(a)).not.toEqual(purposeOf({...a,amount:'28.00'}));
    expect(purposeOf(a)).not.toEqual(purposeOf(parseBankCode(sample,1000)!));
  });
  it.each(['&pa=second@invalid','&am=500','&x=bad','&sign=text','&url=https://example.org','&cu=USD','&tr=order','&tn=%0aTest'])('rejects conflicting or unsupported QR parameters %s',extra=>{
    expect(parseBankCode(sample+extra)).toBeNull();
  });
  it('blocks zero, negative, missing, mislabeled and ambiguous amounts',()=>{
    for(const amount of ['0','-1','1e4','100.999','1000000','abc'])expect(parseBankCode(sample.replace('280',amount))).toBeNull();
    expect(canHandoff(parseBankCode(sample.replace('&am=280',''))!)).toBe(false);
    expect(parseBankCode(sample.replace('INR','USD'))).toBeNull();
    expect(parseBankCode(sample.replace('Store','Store%E2%80%AE'))).toBeNull();
    for(const bad of ['two two','200 30','two or three','not ten','one and','12.001','zero'])expect(singleSpokenAmount(bad)).toBeNull();
    expect(singleSpokenAmount('two hundred and eighty rupees')).toBe('280.00');
    expect(singleSpokenAmount('280.05')).toBe('280.05');
  });
});
describe('steady reading',()=>{
  it('distinguishes high-contrast QR edges from a blank lens',()=>{
    const view=new SteadyView();
    const binary=new Uint8ClampedArray(80*4).map((_,i)=>Math.floor(i/4)%2?255:0);
    expect(view.update(binary,0).textured).toBe(true);
    expect(view.update(binary,2000).ready).toBe(true);
    expect(view.update(new Uint8ClampedArray(binary.length),2020).textured).toBe(false);
  });
  it('invalidates late results on motion, rate limits and suppresses repetitive reading',()=>{
    const view=new SteadyView();
    const frame=new Uint8ClampedArray(80*4).map((_,i)=>Math.floor(i/4)%2?200:0);
    expect(view.update(frame,0).ready).toBe(false);
    expect(view.update(frame,1799).ready).toBe(false);
    expect(view.update(frame,1800)).toMatchObject({ready:true,textured:true});
    const rev=view.revision;
    view.mark(1800);
    expect(view.update(frame,2000).ready).toBe(false);
    expect(view.update(new Uint8ClampedArray(80*4),9000).ready).toBe(false);
    expect(view.revision).toBeGreaterThan(rev);
    expect(view.fresh('Office Room',100)).toBe(true);
    expect(view.fresh('OFFICE ROOM.',12000)).toBe(false);
  });
  it('does not send authentication, private or ambiguous OCR to speech',()=>{
    const r={text:'Lotus Clinic',confidence:85,words:['Lotus','Clinic'].map(text=>({text,confidence:85,line:0,x0:0,y0:0,x1:10,y1:10})),width:10,height:10};
    expect(safePrint(r,false).kind).toBe('read');
    for(const text of ['Enter OTP','Sign in','Password required','UPI PIN','4400 0000 0000 0000'])
      expect(safePrint({...r,text},true).kind).toBe('private');
    expect(safePrint({...r,confidence:30},false).kind).toBe('unclear');
  });
});
