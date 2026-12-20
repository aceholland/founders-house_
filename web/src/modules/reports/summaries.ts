import { isConfirmed, type Pin, type PinKind } from '../routes/pins';

// A conservative local preview rule until an accessibility group reviews
// consent, population size and coarse geography. Never use this as proof
// of independent households or as authorization to publish a report.
export const PREVIEW_MINIMUM = 5;
const WINDOW=30*86400000;
type RepairRow = {kind:PinKind; area:string; sites:string; period:string};
type Bucket = {kind:PinKind; area:string; sites:Set<string>; witnesses:Set<string>};
const usable=(id:string)=>/^[a-z0-9_-]{1,64}$/i.test(id)&&!['file','local','unknown'].includes(id.toLowerCase());

export function repairSummary(pins:readonly Pin[],consent:boolean,now=Date.now()):RepairRow[] {
  if(!consent)return [];
  const buckets=new Map<string,Bucket>();
  const seen=new Set<string>();
  for(const pin of pins){
    if(!pin.id||seen.has(pin.id)||!isConfirmed(pin,now))continue;
    const voters=new Set(pin.confirmations.filter(id=>{
      const time=pin.observedAt?.[id]??pin.lastConfirmed;
      return usable(id)&&Number.isFinite(time)&&time<=now&&now-time<WINDOW;
    }).map(id=>id.toLowerCase()));
    if(voters.size<2)continue;
    seen.add(pin.id);
    // Coarse 0.1-degree cells. Collapse multiple pins in one smaller
    // neighbourhood before counting coverage. IDs and coordinates stay private.
    const area=(Math.floor(pin.lat*10)/10).toFixed(1)+', '+(Math.floor(pin.lon*10)/10).toFixed(1);
    const key=pin.kind+'|'+area;
    const group=buckets.get(key)??{kind:pin.kind,area,sites:new Set<string>(),witnesses:new Set<string>()};
    group.sites.add(Math.floor(pin.lat*200)+'/'+Math.floor(pin.lon*200));
    voters.forEach(v=>group.witnesses.add(v));
    buckets.set(key,group);
  }
  return [...buckets.values()].filter(b=>b.witnesses.size>=PREVIEW_MINIMUM&&b.sites.size>=PREVIEW_MINIMUM)
    .map(b=>({kind:b.kind,area:b.area,sites:b.sites.size<10?'5–9':b.sites.size<20?'10–19':'20+',period:'Last 30 days'}));
}

export const categories=['Food','Travel','Health','Education','Home','Other'] as const;
export const kinds=['Expense','Refund','Pending','Reversed','Practice'] as const;
export type Category=typeof categories[number];
export type Kind=typeof kinds[number];
export type Entry={day:string;paise:number;kind:Kind;category:Category};
export function today(date=new Date()) {
  return [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
}
export function validDate(day:string) {
  if(!/^(?:19|20)\d{2}-\d{2}-\d{2}$/.test(day))return false;
  const ms=Date.parse(day+'T00:00:00Z');
  return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===day;
}
export function parseAmount(value:string) {
  const parts=value.trim().match(/^(0|[1-9]\d{0,5})(?:\.(\d{1,2}))?$/);
  if(!parts)return;
  const paise=Number(parts[1])*100+Number((parts[2]??'').padEnd(2,'0'));
  return paise>0?paise:undefined;
}
export function validEntry(entry:Entry,now=today()){
  return Number.isSafeInteger(entry.paise)&&entry.paise>0&&entry.paise<=99999999&&
    validDate(entry.day)&&entry.day<=now&&categories.includes(entry.category)&&kinds.includes(entry.kind);
}
export function duplicate(a:Entry,b:Entry){
  return a.day===b.day&&a.paise===b.paise&&a.kind===b.kind&&a.category===b.category;
}
export function totals(entries:readonly Entry[],from='',to='',now=today()){
  if((from&&!validDate(from))||(to&&!validDate(to))||(from&&to&&from>to))return;
  const rows:Entry[]=[];
  const days:string[]=[];
  const byCategory=new Map<Category,number>();
  let expenses=0,refunds=0,duplicates=0,excluded=0,outside=0;
  for(const entry of entries){
    if(!validEntry(entry,now)){excluded++;continue;}
    if((from&&entry.day<from)||(to&&entry.day>to)){outside++;continue;}
    if(entry.kind!=='Expense'&&entry.kind!=='Refund'){excluded++;continue;}
    if(rows.some(other=>duplicate(entry,other))){duplicates++;continue;}
    rows.push(entry);days.push(entry.day);
    const delta=entry.kind==='Refund'?-entry.paise:entry.paise;
    byCategory.set(entry.category,(byCategory.get(entry.category)??0)+delta);
    if(entry.kind==='Refund')refunds+=entry.paise;
    else expenses+=entry.paise;
  }
  days.sort();
  return {expenses,refunds,net:expenses-refunds,byCategory,count:rows.length,
    duplicates,excluded,outside,first:days[0],last:days[days.length-1]};
}
export const money=(paise:number)=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(paise/100);

