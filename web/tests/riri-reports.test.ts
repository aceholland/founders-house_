import { describe,expect,it } from 'vitest';
import type {Pin} from '../src/modules/routes/pins';
import { duplicate,money,parseAmount,repairSummary,totals,validDate,validEntry,type Entry } from '../src/modules/reports/summaries';

const now=Date.UTC(2026,4,6);
function pin(i:number,extra:Partial<Pin>={}):Pin{
  return {kind:'kerb',id:'private-pin-'+i,lat:12.301+i*.01,lon:76.82848,source:'manual',
    created:now,lastConfirmed:now,confirmations:['reporterA','private'+i],...extra};
}
const area=Array.from({length:5},(_,i)=>pin(i));
describe('Repair previews',()=>{
  it('requires opt-in and suppresses sparse areas, repeated and same-site reports',()=>{
    expect(repairSummary(area,false,now)).toEqual([]);
    expect(repairSummary(area.slice(1),true,now)).toEqual([]);
    expect(repairSummary(area.map(p=>({...p,id:'same'})),true,now)).toEqual([]);
    expect(repairSummary(area.map(p=>({...p,lat:area[0].lat})),true,now)).toEqual([]);
    expect(repairSummary(area.map(p=>({...p,confirmations:['a','b']})),true,now)).toEqual([]);
  });
  it('never grants independent weight to imported, stale or placeholder witnesses',()=>{
    for(const invalid of ['file','FILE','local','unknown']){
      const reports=area.map((p,i)=>({...p,confirmations:[invalid,'person'+i]}));
      expect(repairSummary(reports,true,now)).toEqual([]);
    }
    expect(repairSummary(area,true,now+30*86400000)).toEqual([]);
    const expired=[pin(0,{observedAt:{reporterA:now-31*86400000}}),...area.slice(1)];
    expect(repairSummary(expired,true,now)).toEqual([]);
  });
  it('returns only a broad area, type, time window and bucketed count',()=>{
    const result=repairSummary(area,true,now);
    expect(result).toEqual([{kind:'kerb',area:'12.3, 76.8',period:'Last 30 days',sites:'5–9'}]);
    expect(JSON.stringify(result)).not.toMatch(/private|reporter|12\.301|76\.828/);
    expect(repairSummary([...area.slice(1),pin(0,{kind:'blocked'})],true,now)).toEqual([]);
    expect(repairSummary([...area.slice(1),pin(0,{lat:36.88})],true,now)).toEqual([]);
  });
  it('drops a group after the repaired location is removed',()=>{
    expect(repairSummary(area,true,now)).toHaveLength(1);
    expect(repairSummary(area.filter(p=>p.id!==area[2].id),true,now)).toHaveLength(0);
  });
});
const e:Entry={kind:'Expense',category:'Travel',day:'2025-02-14',paise:1010};
const date='2025-02-15';
describe('Session-only spending',()=>{
  it('converts rupees to integer paise exactly, rejecting unsafe and ambiguous input',()=>{
    expect(parseAmount('0.01')).toBe(1);
    expect(parseAmount('101.1')).toBe(10110);
    expect(parseAmount('999999.99')).toBe(99999999);
    for(const amount of ['','0','0.00','12 34','-2','1e3','1.005','1000000','500 rupees','+4'])expect(parseAmount(amount)).toBeUndefined();
    expect(money(1010)).toContain('10.10');
  });
  it('validates real dates, categories, supported states and future entries',()=>{
    expect(validDate('2024-02-29')).toBe(true);
    expect(validDate('2025-02-29')).toBe(false);
    expect(validEntry({...e,day:'2025-02-16'},date)).toBe(false);
    expect(validEntry({...e,category:'private' as never},date)).toBe(false);
    expect(validEntry({...e,paise:5.5},date)).toBe(false);
    expect(totals([e],'2025-02-15','2025-02-14',date)).toBeUndefined();
  });
  it('separates pending, reversed, duplicates and practice from refunds and expenses',()=>{
    const rows:Entry[]=[e,e,{...e,kind:'Refund',paise:400},{...e,kind:'Reversed'},{...e,kind:'Practice'},{...e,kind:'Pending'}];
    const total=totals(rows,'','',date)!;
    expect(total).toMatchObject({expenses:1010,refunds:400,net:610,excluded:3,count:2,duplicates:1});
    expect(total.byCategory.get('Travel')).toBe(610);
    expect(duplicate(e,{...e})).toBe(true);
    expect(duplicate(e,{...e,category:'Health'})).toBe(false);
  });
  it('recomputes totals after category corrections, range changes and deletion',()=>{
    const rows:Entry[]=[{...e,category:'Food'},{...e,day:date,kind:'Refund'}];
    const total=totals(rows,e.day,e.day,date)!;
    expect(total).toMatchObject({first:e.day,last:e.day,net:1010,outside:1});
    expect(total.byCategory.get('Food')).toBe(1010);
    expect(total.byCategory.has('Travel')).toBe(false);
    expect(totals(rows.slice(1),'','',date)?.net).toBe(-1010);
    expect(totals([],'','',date)?.count).toBe(0);
  });
});
