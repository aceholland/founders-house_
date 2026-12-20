import {useSyncExternalStore} from 'react';
import {Capacitor, registerPlugin, type PluginListenerHandle} from '@capacitor/core';
import {navigate} from '../../core/nav';
import {recentSignals,forgetSignals,type Signal} from '../../core/context5';
import {steps, isTool, allowedRequest, needsLiveCheck, type Tool} from './planner';

export interface ModelState{
  installed:boolean;loaded:boolean;busy:boolean;
  freeBytes:number;availableBytes:number;totalBytes:number;modelBytes:number;model:string;
}
interface RiriReason{
  status():Promise<ModelState>;
  importModel():Promise<{installed:boolean}>;
  ask(input:{prompt:string}):Promise<{text:string}>;
  stop():Promise<void>;
  removeModel():Promise<void>;
  addListener(event:'progress',cb:(p:{bytes:number;total:number})=>void):Promise<PluginListenerHandle>;
}
export const engine=registerPlugin<RiriReason>('RiriReason');
export const hasEngine=()=>Capacitor.isPluginAvailable('RiriReason');
export const GIG=1e9;
export const SIZE=3659530240;
export const SHA='0b2a8980ce155fd97673d8e820b4d29d9c7d99b8fa6806f425d969b145bd52e0';

type Journey={tools:Tool[];index:number;origin:'Gemma 4 E4B'|'Offline match'|'Routine'};
let active:Journey|null=null;
const subs=new Set<()=>void>();
const publish=(next:Journey|null)=>{active=next;subs.forEach(fn=>fn());};
export function useJourney(){return useSyncExternalStore(fn=>{subs.add(fn);return ()=>{subs.delete(fn);};},()=>active);}
let expiry:ReturnType<typeof setTimeout>|undefined;
export function endJourney(){clearTimeout(expiry);if(active)publish(null);}
function go(next:Journey){
  clearTimeout(expiry);
  expiry=setTimeout(endJourney,30*60_000);
  publish(next);
  navigate('/'+next.tools[next.index]);
}
export function beginJourney(tools:Tool[],origin:Journey['origin']){
  if(!tools.length||tools.length>4||!tools.every(isTool))return;
  go({tools:tools.slice(),origin,index:0});
}
export function advanceJourney(){
  if(!active)return;
  if(active.index+1<active.tools.length)go({...active,index:active.index+1});
  else endJourney();
}
export function previousStep(){
  if(active&&active.index>0)go({...active,index:active.index-1});
}
export function returnToJourney(){if(active)go(active);}
export function journeyCommand(t:string){
  if(!active)return;
  if(/^(?:end plan|close plan|योजना बंद करो)$/.test(t)){endJourney();return 'Plan closed.';}
  if(/^(?:resume plan|योजना पर लौटो)$/.test(t)){returnToJourney();return 'Opening current step.';}
  if(/^(?:previous plan step|back one plan step|पिछला कदम)$/.test(t)){
    const previous=active.tools[active.index-1];
    previousStep();return previous?'Opening '+steps[previous][0]+'.':'Already at the first step.';
  }
  if(/^(?:next plan step|अगला कदम)$/.test(t)){
    const tool=active.tools[active.index+1];
    advanceJourney();return tool?'Opening '+steps[tool][0]+'.':'Plan closed.';
  }
}
export type Request={goal:string;kind:'plan'|'answer';observations:Signal[];issued:number};
let request:Request|null=null;
let pendingTimer:ReturnType<typeof setTimeout>|undefined;
export function dropRequest(){clearTimeout(pendingTimer);request=null;}
export function takeGoal(){
  const value=request;dropRequest();
  return value&&performance.now()-value.issued<15000?value:null;
}
export function planGoal(goal:string){return queueRequest(goal,'plan');}
export function askGemma(question:string){return queueRequest(question,'answer');}
function queueRequest(goal:string,kind:Request['kind']){
  dropRequest();
  if(!allowedRequest(goal))return 'Describe a task without personal details, payments or emergency requests.';
  if(needsLiveCheck(goal))return 'Riri cannot decide when to cross or which way to move. Use your usual mobility aid.';
  // A study question must not inherit observations from the camera or microphone.
  request={goal:goal.trim(),kind,observations:kind==='plan'?recentSignals():[],issued:performance.now()};
  pendingTimer=setTimeout(dropRequest,15000);
  // Changing just the query leaves the original React component mounted.
  // Dispatch to it even from the dedicated model setup view.
  if(location.hash.split('?')[0]==='#/companion')window.dispatchEvent(new Event('riri:plan'));
  else navigate(kind==='plan'?'/companion':'/companion?mode=study');
  return kind==='plan'?'Opening task planner.':'Opening study question.';
}
export function resetSession(){
  dropRequest();endJourney();forgetSignals();
  // The native service cancels work on pause. A delayed stop could otherwise
  // race a new import as Android returns from its document picker.
  if(typeof document!=='undefined'&&!document.hidden&&hasEngine())void engine.stop().catch(()=>{});
}
