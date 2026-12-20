import {useSyncExternalStore} from 'react';
import {announce,feedback,onStopAll,Priority,useCaption} from '../../core/feedback';
import {navigate,useRoute} from '../../core/nav';
import {selectExample} from '../../core/rehearsal';
import {useVoiceActions} from '../../core/voice';
import {chapters,type Chapter} from './chapters';
import './tour.css';

type Lesson={step:Chapter;practice:boolean};
let active:Lesson|null=null;
const listeners=new Set<()=>void>();
function publish(lesson:Lesson|null){
  active=lesson;
  selectExample(lesson?.practice?lesson.step.sample??null:null);
  listeners.forEach(fn=>fn());
}
function clear(){if(active)publish(null);}
onStopAll(clear);
if(typeof window!=='undefined')window.addEventListener('hashchange',()=>{
  if(active?.practice&&location.hash==='#/memory'&&['/scene','/see'].includes(active.step.path))return;
  if(active&&location.hash!=='#'+active.step.path)clear();
},true);

export function launch(step:Chapter,example:boolean){
  if(!chapters.includes(step)||document.hidden||feedback.current?.priority===Priority.DANGER)return;
  publish({step,practice:!!step.sample&&example});
  navigate(step.path);
}

export function TourBar(){
  const current=useSyncExternalStore(fn=>{listeners.add(fn);return ()=>{listeners.delete(fn);};},()=>active);
  const route=useRoute(),{event}=useCaption();
  return current&&(route.path===current.step.path.split('?')[0]||(current.practice&&route.path==='/memory'))&&event?.priority!==Priority.DANGER?
    <LessonBar lesson={current}/>:null;
}

function LessonBar({lesson}:{lesson:Lesson}){
  const {step,practice}=lesson;
  const index=chapters.indexOf(step), next=chapters[index+1];
  function back(to=step){
    // A change of source always passes through the index and a fresh
    // user choice. Never switch from a practice feed to a live sensor.
    navigate('/tour?at='+to.id);
  }
  function advance(){
    if(!next)return back();
    if(next.path===step.path&&step.sample===next.sample){
      launch(next,practice);
      window.scrollTo(0,0);
    }else back(next);
  }
  useVoiceActions('',[
    {say:['next demo','next example'],run:advance},
    {say:['walkthrough steps','back to walkthrough'],run:()=>back()},
    {say:['read this step','explain this step'],run:()=>announce(step.instruction)}
  ]);
  return <aside className="tour-bar" aria-label="Walkthrough step">
    <div className="tour-top"><span>{step.time} · {step.title}</span>
      <button onClick={()=>back()}>All steps</button>
    </div>
    {practice&&<p className="tour-status" role="status">Practice image · No live camera or walking guidance. Sample memories are temporary.</p>}
    <p>{step.instruction}</p>
    <div className="tour-controls">
      <button onClick={()=>announce(step.instruction)}>Read this step</button>
      <button onClick={advance}>{next?'Next demo':'Finish'}</button>
      <button onClick={()=>{if(location.hash==='#/')clear();else navigate('/');}}>Exit</button>
    </div>
  </aside>;
}
