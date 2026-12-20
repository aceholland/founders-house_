import {commandText} from '../../core/router';
import {isInfo,planRequest,type Step} from '../../core/assistant';
import {privateReading} from '../read/reading';

export type Routine={name:string;commands:string;enabled:boolean};
const key='riri.routines.v1',receiptKey='riri.activity.v1',optIn='riri.activity.on.v1';
export const preset:Routine={name:'Morning',commands:'time then battery then network',enabled:true};
export function safePlan(commands:string){
  if(typeof commands!=='string'||privateReading(commands))return null;
  const steps=planRequest(commands);
  if(!steps||steps.some(step=>!isInfo(step)&&!['app','tool','wifi','display','bluetooth','sound','permissions','accessibility','timer','alarm'].includes(step.kind)))return null;
  return steps;
}
export function validName(name:string){
  return typeof name==='string'&&/^[\p{L}\p{M}][\p{L}\p{M}\- ]{1,31}$/u.test(name.trim())&&
    !/\b(?:stop|never|cancel|pay|no|not|approve|delete|confirm|bank|upi|pin)\b/i.test(name)&&!privateReading(name);
}
export function routelist(raw:unknown):Routine[]{
  if(!Array.isArray(raw))return [];
  const result:Routine[]=[];
  for(const r of raw){
    if(!r||!validName(r.name)||!safePlan(r.commands)||typeof r.enabled!=='boolean')continue;
    if(!result.some(x=>commandText(r.name)===commandText(x.name)))result.push({name:r.name.trim(),commands:r.commands,enabled:r.enabled});
    if(result.length>=12)break;
  }
  return result;
}
export function routines(){try{return routelist(JSON.parse(localStorage.getItem(key)??'[]'));}catch{return [];}}
export function storeRoutines(rows:Routine[]){
  if(routelist(rows).length!==rows.length)return false;
  try{if(!rows.length)localStorage.removeItem(key);else localStorage.setItem(key,JSON.stringify(rows));return true;}catch{return false;}
}
export const outcomes=['Read','Review started','Discarded','Expired','Handed off','Changed','Unavailable'] as const;
export type Outcome=typeof outcomes[number];
export type Receipt={at:number;label:string;outcome:Outcome};
const categories=['Phone status','Clock','App','Settings','Message draft','Phone dialer','Calendar','Search','Riri tool','Map','Volume'];
export function label(step:Step){
  if(isInfo(step))return categories[0];
  switch(step.kind){
    case 'timer':case 'alarm':return categories[1];
    case 'app':return categories[2];
    case 'sms':case 'whatsapp':return categories[4];
    case 'call':return categories[5];
    case 'calendar':return categories[6];
    case 'search':case 'youtube':return categories[7];
    case 'tool':return categories[8];
    case 'map':return categories[9];
    case 'volume':return categories[10];
    default:return categories[3];
  }
}
export function trimHistory(raw:unknown,now=Date.now()):Receipt[]{
  if(!Array.isArray(raw))return [];
  return raw.filter(r=>r&&Number.isFinite(r.at)&&r.at<=now&&now-r.at<7*86400000&&categories.includes(r.label)&&outcomes.includes(r.outcome))
    .slice(0,32).map(({at,label,outcome})=>({at,label,outcome}));
}
export function historyOn(){try{return localStorage.getItem(optIn)==='1';}catch{return false;}}
export function loadHistory():Receipt[]{
  try{
    if(!historyOn())return [];
    const clean=trimHistory(JSON.parse(localStorage.getItem(receiptKey)??'[]'));
    localStorage.setItem(receiptKey,JSON.stringify(clean));return clean;
  }catch{return [];}
}
export function keepHistory(value:boolean){
  try{
    if(value)localStorage.setItem(optIn,'1');else{localStorage.removeItem(receiptKey);localStorage.removeItem(optIn);}
    return true;
  }catch{return false;}
}
export function record(step:Step,outcome:Outcome){
  if(!historyOn())return;
  const receipts=trimHistory([{at:Date.now(),label:label(step),outcome},...loadHistory()]);
  try{localStorage.setItem(receiptKey,JSON.stringify(receipts));}catch{/* A failed local log must never retry a handoff. */}
}

export function parseAppointment(text:string){
  const date=text.match(/\b(20\d{2})-(\d\d)-(\d\d)\b/);
  const time=text.match(/\b(\d{1,2}):([0-5]\d)\s*(am|pm)?\b/i);
  let clock='';
  if(time){
    let hour=Number(time[1]);
    if(time[3]&&hour>=1&&hour<=12)hour=hour%12+(/^p/i.test(time[3])?12:0);
    else if(time[3])hour=99;
    if(hour<24)clock=String(hour).padStart(2,'0')+':'+time[2];
  }
  return {date:date?.[0]??'',clock};
}
export function appointmentTime(date:string,clock:string){
  if(!/^20\d{2}-\d{2}-\d{2}$/.test(date)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(clock))return null;
  const when=new Date(date+'T'+clock+':00');
  if(!Number.isFinite(when.getTime())||when.getMonth()+1!==Number(date.slice(5,7))||
    when.getDate()!==Number(date.slice(8))||when.getHours()!==Number(clock.slice(0,2)))return null;
  return when;
}

// Decode a bounded calendar value without ever retaining the event title,
// address, attendees or other fields. All-day DTEND is exclusive.
function icalTime(line:string,localZone:string){
  const allDay=/^DT(?:START|END);VALUE=DATE:(20\d\d)(\d\d)(\d\d)$/i.exec(line);
  if(allDay)return appointmentTime(allDay.slice(1).join('-'),'00:00')?.getTime()??NaN;
  const m=/^DT(?:START|END)(?:;VALUE=DATE-TIME)?(?:;TZID="?([a-z\d_+\-/]{1,70})"?)?:(20\d\d)(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)(Z?)$/i.exec(line);
  if(!m||+m[5]>23||+m[6]>59||+m[7]>59||m[1]&&m[8])return NaN;
  const date=m.slice(2,5).join('-'),clock=m.slice(5,7).join(':'),zone=(m[1]||m[8]).toLowerCase();
  if(!zone||zone===localZone){
    const local=appointmentTime(date,clock);
    return local?local.getTime()+Number(m[7])*1000:NaN;
  }
  if(new Date(date+'T00:00:00Z').getUTCDate()!==Number(m[4]))return NaN;
  const offset=zone==='z'||zone==='utc'||zone==='etc/utc'?'Z':
    zone==='asia/kolkata'||zone==='asia/calcutta'?'+05:30':'';
  return offset?Date.parse(date+'T'+clock+':'+m[7]+offset):NaN;
}
export function busyTimes(ics:string){
  if(ics.length>1000000||!/^BEGIN:VCALENDAR\s*$/im.test(ics.replace(/^\uFEFF/,''))||!/^END:VCALENDAR\s*$/im.test(ics))throw new Error('Select a calendar export under 1 MB.');
  const times:{from:number;to:number}[]=[];let skipped=0;
  const local=Intl.DateTimeFormat().resolvedOptions().timeZone.toLowerCase();
  const events=ics.replace(/\r?\n[ \t]/g,'').split(/^BEGIN:VEVENT\s*$/im).slice(1);
  for(const event of events){
    const block=event.split(/^END:VEVENT\s*$/im,1)[0];
    if(/^STATUS:CANCELLED|^TRANSP:TRANSPARENT/im.test(block))continue;
    const starts=block.match(/^DTSTART[;:].+$/gim)??[],ends=block.match(/^DTEND[;:].+$/gim)??[];
    if(starts.length!==1||ends.length>1||block===event||/^(?:RRULE|RDATE|EXDATE|DURATION|RECURRENCE-ID)[;:]/im.test(block)){
      skipped++;continue;
    }
    const from=icalTime(starts[0],local);
    const day=/;VALUE=DATE:/i;
    let to=icalTime(ends[0]??'',local);
    if(day.test(starts[0])&&!ends.length){
      const next=new Date(from);next.setDate(next.getDate()+1);to=next.getTime();
    }else if(ends.length&&day.test(starts[0])!==day.test(ends[0]??'')){skipped++;continue;}
    if(!Number.isFinite(from)||!(to>from)){skipped++;continue;}
    times.push({from,to});
  }
  return {times,skipped};
}
export function nextSlot(times:{from:number;to:number}[],from:number,minutes:number){
  if(!Number.isFinite(from)||!Number.isInteger(minutes)||minutes<1||minutes>1440)return null;
  let start=from;
  for(const event of [...times].sort((a,b)=>a.from-b.from)){
    if(event.from>=start+minutes*60_000)break;
    if(event.to>start)start=Math.ceil(event.to/60_000)*60_000;
  }
  return start===from?null:new Date(start);
}
export function conflicts(times:{from:number;to:number}[],from:number,to:number){
  return times.filter(r=>r.from<to&&r.to>from).length;
}
export function replyDraft(topic:string,style:'brief'|'formal'|'casual',hindi=false){
  const note=topic.trim().replace(/\s+/g,' ').slice(0,180);
  const intro=hindi?{brief:'मुझे संदेश मिला।',formal:'आपके संदेश के लिए धन्यवाद।',casual:'शुक्रिया, संदेश मिल गया!'}:
    {brief:'Message received.',formal:'Thank you for your message.',casual:'Thanks, got it!'};
  return intro[style]+(note?(hindi?' इस विषय पर मैं जवाब दूँगा। ':' I will get back to you about ')+note+(hindi?'।':'.'):'');
}
