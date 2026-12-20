import {useEffect, useRef} from 'react';
import {feedback, onStopAll, Priority} from './feedback';
import {navigate} from './nav';

type Path = '/see' | '/guide';
export type CameraAction = 'start' | 'describe' | 'read' | 'handwriting' | 'scan';
let pending: {path: Path; action: CameraAction; at: number} | undefined;
const activePath=()=>location.hash.replace(/^#/,'').split('?')[0];
const listeners=new Set<()=>void>();
const clear=()=>{pending=undefined;};
onStopAll(clear);
if(typeof window!=='undefined')window.addEventListener('hashchange',()=>{
  if(pending && pending.path!==activePath())clear();
});

// A URL, refresh, history traversal or Android shortcut cannot grant permission
// to acquire a sensor. Only an explicit, current in-app request can do so.
export function requestCamera(path: Path, action: CameraAction) {
  if(feedback.current?.priority===Priority.DANGER || (typeof document!=='undefined' && document.hidden))return;
  pending={path,action,at:performance.now()};
  if(activePath()!==path)navigate(path);
  else listeners.forEach(notify=>notify());
}

export function useCameraRequest(path:Path,run:(action:CameraAction)=>void) {
  const current=useRef(run);
  current.current=run;
  useEffect(()=>listenCameraRequests(path,action=>current.current(action)),[path]);
}

export function listenCameraRequests(path:Path,run:(action:CameraAction)=>void) {
  let timer:number | undefined;
  const schedule=()=>{
    clearTimeout(timer);
    timer=window.setTimeout(()=>{
      const request=pending;
      if(request?.path!==path)return;
      clear();
      // A lazy screen can finish loading after a newer action, a stop,
      // or an interruption. Never replay a request behind another dialog.
      if(activePath()!==path || performance.now()-request.at>10000 ||
        document.hidden || document.querySelector('dialog[open]') ||
        feedback.current?.priority===Priority.DANGER)return;
      run(request.action);
    },0);
  };
  listeners.add(schedule);
  schedule();
  return ()=>{listeners.delete(schedule);clearTimeout(timer);};
}
