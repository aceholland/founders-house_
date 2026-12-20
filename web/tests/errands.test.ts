import { describe, expect, it } from 'vitest';
import { blank, comparePacks, currentReview, paise, reviewPlan, rupees } from '../src/modules/errands/plan';

describe('errand reviews without provider actions', () => {
  const trip={...blank('ride'),pickup:'Gate A', destination:'Clinic B',needs:['Wheelchair lift']};
  it('keeps the exact address and checklist, without a fare or vehicle claim', () => {
    const reviewed=reviewPlan(trip,1000);
    expect(reviewed.pickup).toBe('Gate A');
    expect(reviewed.destination).toBe('Clinic B');
    expect(reviewed.summary).toMatch(/Fare unknown.*Wheelchair lift.*unverified/);
    expect(currentReview(reviewed,trip,['uber'],1001)).toBe(true);
    expect(currentReview(reviewed,trip,[],1001)).toBe(false);
    expect(currentReview(reviewed,trip,['uber'],91000)).toBe(false);
    expect(currentReview(reviewed,trip,['uber'],999)).toBe(false);
    expect(currentReview({...reviewed,destination:'Gate D'},trip,['uber'],1001)).toBe(false);
    expect(currentReview(reviewed,{...trip,pickup:'Gate C'},['uber'],1001)).toBe(false);
  });
  it('rejects mismatched providers, equal addresses and concealed direction controls',()=>{
    expect(()=>reviewPlan({...trip,provider:'swiggy'})).toThrow();
    expect(()=>reviewPlan({...trip,destination:'Gate a'})).toThrow();
    expect(()=>reviewPlan({...trip,destination:'Gate\u202eA'})).toThrow();
  });
  it('keeps paise exact and treats missing prices or tax as unknown',()=>{
    expect(paise('₹12.05')).toBe(1205);
    expect(rupees(10)).toBe('₹0.10');
    for(const price of ['','-10','10.001','1e5','10 or 12'])expect(paise(price)).toBeNull();
    const plan={...blank('shop'),items:[{name:'Milk',count:'3',price:'20.35'}],fees:'0.05'};
    expect(reviewPlan(plan).summary).toContain('Entered total ₹61.10');
    expect(reviewPlan({...plan,fees:''}).summary).toContain('Final total unknown');
    expect(reviewPlan({...plan,items:[{name:'Milk',count:'3',price:''}]}).summary).toContain('Final total unknown');
    expect(()=>reviewPlan({...plan,items:[{name:'Milk',count:'-1',price:'20'}]})).toThrow();
  });
  it('requires a fresh meal review after any substitution, address, price, quantity or note change',()=>{
    const line={name:'Plain dosa',count:'1',price:'70'};
    const plan={...blank('meal'),venue:'Café',items:[line],destination:'Reception',fees:'10',note:'No substitutions'};
    const reviewed=reviewPlan(plan,100);
    expect(reviewed.summary).toContain('Entered total ₹80.00');
    expect(reviewed.summary).toContain('Delivery to Reception');
    for(const patch of [{items:[{...line,name:'Masala dosa'}]},{items:[{...line,count:'2'}]},
      {items:[{...line,price:'75'}]},{fees:'30'},{note:'Substitute'},{destination:'Room A'},{provider:'zomato'}]){
      expect(currentReview(reviewed,{...plan,...patch},['swiggy','zomato'],101)).toBe(false);
    }
  });
  it('compares equivalent pack units before display rounding',()=>{
    expect(comparePacks('80','400','100','600')?.winner).toBe('B');
    expect(comparePacks('2','500','4','1000')?.winner).toBe('equal');
    expect(comparePacks('1','50000','1.01','50000')?.winner).toBe('A');
    expect(comparePacks('0','0','5','30')).toBeNull();
  });
});
