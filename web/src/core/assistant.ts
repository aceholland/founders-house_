import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { commandText, parseCommand } from './router';
import { navigate } from './nav';
import { TOOLS } from './tools';
import { onStopAll } from './feedback';
import { hasEngine, planGoal } from '../modules/companion/session';

export interface DeviceInfo { battery:number; charging:boolean; network:string; volume:number }
export interface AppChoice { name:string; pkg:string }
export type Step = {
  kind:'battery'|'network'|'time'|'date'|'level'|'app'|'wifi'|'bluetooth'|'sound'|'accessibility'|'display'|'permissions'|'timer'|'alarm'|'calendar'|'youtube'|'search'|'map'|'volume'|'call'|'sms'|'whatsapp'|'tool';
  label:string; value?:string; number?:number; phone?:string;
  starts?:number; ends?:number; location?:string;
};
interface Bridge {
  exportReports(input:{json:string}):Promise<{saved:boolean}>;
  status():Promise<DeviceInfo>;
  open(step:Step):Promise<DeviceInfo|undefined>;
  score(args:{query:string;options:string[];catalogue?:boolean}):Promise<{scores:number[];dimensions:number}>;
  findApps(args:{query:string}):Promise<{apps:AppChoice[]}>;
  addListener(name:'shortcut',fn:(e:{page:string})=>void):Promise<PluginListenerHandle>;
}
export const android = registerPlugin<Bridge>('RiriActions');
export const liveActions = () => Capacitor.isPluginAvailable('RiriActions');
export const samples = ['Check battery then network then time', 'Set a timer for 5 minutes', 'Open YouTube', 'Set an alarm for 7:30 am', 'Open accessibility settings', 'Search YouTube for Indian Sign Language', 'Find library on maps','Add calendar event Study group'];
const quick:Record<string,Step> = {
  battery:{kind:'battery',label:'Battery'}, network:{kind:'network',label:'Connection'},
  time:{kind:'time',label:'Time'},date:{kind:'date',label:'Date'},volume:{kind:'level',label:'Media volume'}
};
const settings:Record<string,Step['kind']> = {'wi-fi':'wifi',wifi:'wifi','wi fi':'wifi',bluetooth:'bluetooth',sound:'sound',accessibility:'accessibility',display:'display','riri permission':'permissions','app permission':'permissions'};
const digits:Record<string,number>={one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,twelve:12,fifteen:15,twenty:20,thirty:30,forty:40,fortyfive:45,sixty:60};
const numberFor=(s:string)=> /^\d+$/.test(s)?Number(s):digits[s]??NaN;
const personal = /\b(?:upi|otp|password|passcode|pin|cvv|bank|debit|credit|pay|payment|money|transfer)\b|(?:\d[ -]?){12,}/i;
export const isInfo=(step:Step)=>['battery','time','date','network','level'].includes(step.kind);
export const needsContact=(step:Step)=>['sms','call','whatsapp'].includes(step.kind);
export function contactNumber(value:string) {
  const phone=value.replace(/[\s()-]/g,'');
  return /^\+?\d{7,15}$/.test(phone)?phone:'';
}
function stepFor(raw:string):Step|null {
  const t=commandText(raw);
  let m=t.match(/^(?:(?:check|tell me|what is|what's|show|how much|read) )?(?:the |my |my phone |my phone's )?(battery|network|connection|internet|time|date|volume|media volume)(?: level| status| percentage| left| is left| now)?$/);
  if(m) return quick[m[1].replace('media ','').replace(/^(connection|internet)$/,'network')];
  if(/^(?:what time is it|समय बताओ|कितने बजे हैं)$/.test(t))return quick.time;
  if(/^(?:am i online|check connectivity|इंटरनेट)$/.test(t))return quick.network;
  if(/^(?:बैटरी|बैटरी कितनी है|battery check)$/.test(t))return quick.battery;
  m=t.match(/^(?:open )?([a-z -]+) settings$/);
  if(m && Object.prototype.hasOwnProperty.call(settings,m[1]))return {kind:settings[m[1]],label:'Open '+m[1]+' settings'};
  if(/^(?:open )?(?:riri|app) permissions$/.test(t))return {kind:'permissions',label:'Review Riri permissions'};
  m=t.match(/^(?:set |start )?(?:a )?timer (?:for )?(\w+) (seconds?|minutes?|hours?)$/);
  if(m) {
    const n=numberFor(m[1])*(m[2].startsWith('hour')?3600:m[2].startsWith('min')?60:1);
    return n>=1&&n<=86400 ? {kind:'timer',label:'Start timer for '+m[1]+' '+m[2],number:n}:null;
  }
  m=t.match(/^(?:set |create )?(?:an? )?alarm (?:for |at )?(\w+)(?: (\d{2}))? ?(am|pm|a m|p m)?$/);
  if(m) {
    let h=numberFor(m[1]); const minutes=Number(m[2]||0);
    if(!Number.isFinite(h)||minutes>=60||h>23|| (m[3]&&(!h||h>12)))return null;
    if(m[3])h=h%12+(m[3].startsWith('p')?12:0);
    return {kind:'alarm',number:h*60+minutes,label:'Set alarm for '+String(h).padStart(2,'0')+':'+String(minutes).padStart(2,'0')};
  }
  m=t.match(/^set (?:media )?volume (?:to )?(\d{1,3})(?:%| percent)?$/);
  if(m && +m[1]<=100)return {kind:'volume',number:+m[1],label:'Set media volume to '+m[1]+'%'};
  if(/^(?:dial|call) (?:my )?(?:trusted )?contact$/.test(t))return {kind:'call',label:'Open the dialer for your trusted contact'};
  const input=raw.trim().replace(/^(?:(?:please|kindly|hey riri|riri) )+/i,'').replace(/ please$/i,'');
  const intents:[RegExp,Step['kind'],string][]=[
    [/^(?:search youtube for|find on youtube) (.+)$/i,'youtube','Search YouTube for '],
    [/^(?:web search|search the web for|search for|google) (.+)$/i,'search','Search the web for '],
    [/^(?:show|find) (.+) (?:in|on) maps$/i,'map','Find on a map · '],
    [/^(?:add|create|draft) (?:a )?calendar event (.+)$/i,'calendar','Draft calendar event · '],
    [/^(?:text|message|sms) (?:my )?(?:trusted )?contact (?:saying )?(.+)$/i,'sms','Draft text message · '],
    [/^whatsapp (?:my )?(?:trusted )?contact (?:saying )?(.+)$/i,'whatsapp','Draft WhatsApp message · ']
  ];
  for(const [pattern,kind,label] of intents){
    const value=input.match(pattern)?.[1]?.trim();
    if(value)return {kind,label:label+value,value};
  }
  const cmd=parseCommand(t);
  if(cmd.kind==='open'&&!cmd.practice&&!cmd.query)return {kind:'tool',value:cmd.tool,label:'Open '+(TOOLS.find(a=>a.id===cmd.tool)?.title??cmd.tool)};
  m=t.match(/^(?:launch|open|start) (?:the )?(?:app )?([\p{L}\p{M}\d +&-]{2,60})$/u);
  if(m && !/[:/\\]/.test(raw) && ['unknown','open'].includes(cmd.kind) && !/ (?:or|and|then) | settings$/.test(m[1]))return {kind:'app',value:m[1],label:'Find app '+m[1]};
  return null;
}

// A chain must parse completely. Device readings may be combined with one final handoff.
export function planRequest(raw:string):Step[]|null {
  if(!raw.trim()||raw.length>400||/[\u0000-\u001f\u007f]/.test(raw)||personal.test(raw)||parseCommand(raw).kind==='stop')return null;
  const chunks=raw.trim().split(/\s+(?:(?:and )?then|और फिर)\s+/i);
  if(chunks.length>5)return null;
  const steps:Step[]=[];
  for(const chunk of chunks){
    const step=stepFor(chunk);
    if(!step || (steps.length && !isInfo(steps[steps.length-1])))return null;
    steps.push(step);
  }
  return steps;
}

export function describeInfo(step:Step,data:DeviceInfo,now=new Date()) {
  switch(step.kind) {
    case 'battery': return data.battery<0||data.battery>100?'Battery unavailable':data.battery+'% battery'+(data.charging?', charging':'');
    case 'level':return 'Media volume '+data.volume+'%';
    case 'network':return data.network;
    case 'time':return now.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
    case 'date':return now.toLocaleDateString([],{dateStyle:'full'});
    default:return '';
  }
}

export async function relatedTools(query:string) {
  const {scores,dimensions}=await android.score({query,options:TOOLS.map(t=>t.title+'. '+t.blurb),catalogue:true});
  if(!dimensions||scores.length!==TOOLS.length||!scores.every(Number.isFinite))throw new Error();
  return TOOLS.map((tool,i)=>({tool,score:scores[i]})).sort((a,b)=>b.score-a.score).slice(0,3).map(a=>a.tool);
}

// Keep raw requests out of URLs, logs and persistent storage.
let pending='';
let routineName='';
let appointment:Step|null=null;
let expiry:number|undefined;
export function takeRequest(){const text=pending;pending='';return text;}
export function takeAppointment(){const value=appointment;appointment=null;return value;}
export function takeRoutine(){const name=routineName;routineName='';return name;}
function clearRequest(){pending='';routineName='';appointment=null;clearTimeout(expiry);}
onStopAll(clearRequest);
export function reviewAppointment(step:Step){
  if(step.kind!=='calendar')return;
  clearRequest();appointment={...step};expiry=window.setTimeout(clearRequest,20000);
  navigate('/assistant');
}
export function showAssistant(query='') {
  clearRequest();pending=query;expiry=window.setTimeout(clearRequest,20000);
  if(location.hash==='#/assistant')window.dispatchEvent(new Event('riri:request'));
  else navigate('/assistant');
  return 'Opening phone assistant.';
}
export function specialRequest(raw:string,allowSuggestions=false):string|undefined {
  const t=commandText(raw);
  if(/^(?:open library|read a document|describe a photo|read an article|open a photo|open reader|लाइब्रेरी खोलो)$/.test(t)){navigate('/library');return 'Opening library.';}
  if(/^(?:open notebook|start a conversation|open conversations|ask about notes|open study chat|नोटबुक खोलो)$/.test(t)){navigate('/notebook');return 'Opening notebook.';}
  if(/^(?:open stories|read a story|story library|कहानी सुनाओ)$/.test(t)){navigate('/media?view=stories');return 'Opening stories.';}
  if(/^(?:open handwriting|read handwriting|handwriting mode|लिखावट पढ़ो)$/.test(t)){navigate('/read?mode=handwriting');return 'Opening handwriting.';}
  if(/^(?:study mode|study notes|study this page)$/.test(t)){navigate('/read?mode=study');return 'Opening study mode.';}
  if(!liveActions())return;
  const routine=t.match(/^(?:run routine|start routine|rehearse routine|दिनचर्या चलाओ) (.+)$/);
  if(routine){
    clearRequest();
    if(!/^[\p{L}\p{M}][\p{L}\p{M} -]{1,31}$/u.test(routine[1]))return 'Use the saved routine name.';
    routineName=routine[1];expiry=window.setTimeout(clearRequest,20000);
    if(location.hash==='#/plans')window.dispatchEvent(new Event('riri:routine'));
    else navigate('/plans');
    return 'Opening routine review.';
  }
  if(/^(?:open )?(?:errands|rides and shopping|trips and shopping|ज़रूरी काम|जरूरी काम)$/.test(t)){navigate('/errands');return 'Opening errands.';}
  if(/^(?:plan a ride|find a ride|ride request|book a cab|book a ride)$/.test(t)){navigate('/errands?kind=ride');return 'Opening ride planning.';}
  if(/^(?:shop|shopping list|open shopping|shopping|खरीदारी|खरीदारी की सूची)$/.test(t)){navigate('/errands?kind=shop');return 'Opening shopping.';}
  if(/^(?:food order|plan a meal|order food|meal planner)$/.test(t)){navigate('/errands?kind=meal');return 'Opening meal planning.';}
  if(/^(?:open )?(?:reports|spending summary|repair reports|expense tracker|my expenses|मेरे खर्च|रिपोर्ट खोलो)$/.test(t)){navigate('/reports');return 'Opening reports.';}
  if(/^(?:open updates|my updates|read notifications|read my notifications|daily digest|notification settings|open notifications|मेरे अपडेट)$/.test(t)){navigate('/updates');return 'Opening updates.';}
  if(/^(?:open )?(?:daily plans|my plans|routines|my routines|activity history|मेरी योजनाएँ)$/.test(t)){navigate('/plans');return 'Opening daily plans.';}
  if(/^(?:open )?(?:check ins|check in|check-ins|check-in|place reminders|place alerts|battery alerts|रिमाइंडर खोलो|मुझे याद दिलाओ)$/.test(t)){navigate('/checkin');return 'Opening check-ins.';}
  if(/^(?:open )?(?:phone assistant|device assistant|phone actions|फोन सहायक)$/.test(t))return showAssistant();
  if(/^(?:open )?(?:device check|model check)$/.test(t)){navigate('/check');return 'Opening device check.';}
  const steps=planRequest(raw);
  if(steps && (steps.length>1||steps[0].kind!=='tool'))return showAssistant(raw);
  if(allowSuggestions && !personal.test(raw)&&raw.length<=300 && t.split(' ').length>=3){
    // Only an explicit Ask request may use the planner as a fallback.
    // Live camera / checkout screens keep ownership of their session.
    if(hasEngine() && !/^#\/(?:see|guide|pay|kiosk|narrate|sound|talk|class|control|routes)(?:\?|$)/.test(location.hash))return planGoal(raw);
    return showAssistant(raw);
  }
}
