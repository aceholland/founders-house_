import {useEffect,useRef,useState} from 'react';
import {feedback,onStopAll,useCaption} from '../../core/feedback';
import {useRoute} from '../../core/nav';
import {useResources} from '../../core/resources';
import {useVoiceActions,useVoiceState} from '../../core/voice';
import {stopSpeaking} from '../../core/speech';
import {Screen} from '../../ui/kit';
import {Icon} from '../../ui/Icon';
import {chapters,groups,searchChapters,clipPath,type Chapter} from './chapters';
import {launch} from './TourBar';

const colors=['pink','yellow','peach','green','blue','green','pink','blue','purple','yellow','green','pink'];
const names={wallet:'Wallet',clinic:'Clinic sign',room:'Chair',moving:'Moving chair',hospital:'Registration',ink:'Handwritten line'};

export default function Walkthrough(){
  const {params}=useRoute();
  const first=chapters.find(c=>c.id===params.get('at'))??chapters[0];
  const [step,select]=useState(first);
  const [query,setQuery]=useState('');
  const [playing,setPlaying]=useState(false);
  const [error,setError]=useState('');
  const audio=useRef<HTMLAudioElement|null>(null);
  const index=chapters.indexOf(step),group=groups.indexOf(step.group);
  const {event}=useCaption();
  const voice=useVoiceState(), resources=useResources();
  const microphone=voice.on||resources.includes('microphone');
  function stop(){
    const a=audio.current;
    if(a){a.onended=null;a.onerror=null;a.pause();a.removeAttribute('src');audio.current=null;}
    setPlaying(false);
  }
  useEffect(()=>{const off=onStopAll(stop);return ()=>{off();stop();};},[]);
  useEffect(()=>{if(event||microphone)stop();},[event,microphone]);
  function listen(){
    if(playing){stop();return;}
    if(microphone||feedback.current||document.hidden)return;
    stop();stopSpeaking();setError('');
    const a=audio.current=new Audio(clipPath(index));
    const fail=()=>{if(a===audio.current){stop();setError('Recording unavailable. Read the transcript below.');}};
    a.onended=stop;a.onerror=fail;setPlaying(true);
    void a.play().catch(fail);
  }
  function pick(c?:Chapter){
    if(!c)return;
    stop();setError('');select(c);setQuery('');
    window.scrollTo(0,0);
  }
  function open(sample:boolean){stop();launch(step,sample);}
  useVoiceActions('Feature walkthrough',[
    {say:['next example','next demo'],run:()=>pick(chapters[index+1])},
    {say:['previous example','previous demo'],run:()=>pick(chapters[index-1])},
    {say:['try example','try sample'],run:()=>{if(step.sample)open(true);}},
    {say:['open tool','try this step'],run:()=>open(false)},
    {say:['find example','find demo'],acceptsRest:true,run:q=>{if(q)pick(searchChapters(q)[0]);}},
    ...groups.map(name=>({say:[name.toLowerCase()+' examples'],run:()=>pick(chapters.find(c=>c.group===name))}))
  ]);
  const results=query.trim()?searchChapters(query):chapters.filter(c=>c.group===step.group);
  return <Screen title="Feature walkthrough" subtitle="12 chapters · 86 steps from the video">
    <section className={'tour-card '+colors[group]}>
      <div className="tour-meta"><strong>{String(group+1).padStart(2,'0')} / {step.group}</strong><span>{step.time}</span></div>
      <h2 aria-live="polite">{step.title}</h2>
      <p>{step.instruction}</p>
      {step.sample&&<p className="sample-note">Try the {names[step.sample].toLowerCase()} with the same recognition tools. Practice replaces camera input. Voice is optional.</p>}
      <div className="tour-buttons">
        {step.sample&&<button className="tour-dark" onClick={()=>open(true)}>Try sample</button>}
        <button className={step.sample?'':'tour-dark'} onClick={()=>open(false)}>{step.sample?'Use my own input':'Open this step'} <Icon name="upRight" size={18}/></button>
      </div>
      <div className="tour-controls">
        <button disabled={index===0} onClick={()=>pick(chapters[index-1])} aria-label="Previous example"><Icon name="back"/></button>
        <button onClick={listen} disabled={microphone||!!event}><Icon name={playing?'stop':'sound'} size={18}/>{playing?'Stop audio':'Play narration'}</button>
        <button disabled={index===chapters.length-1} onClick={()=>pick(chapters[index+1])} aria-label="Next example"><Icon name="arrow"/></button>
      </div>
      {microphone&&<p className="small">Turn off voice input to play the recording.</p>}
      {!!error&&<p role="status">{error}</p>}
      <details key={step.id}><summary>Original transcript</summary><p>{step.voice}</p></details>
    </section>
    <label className="field"><span>Find a step</span><input type="search" placeholder="Try wallet, captions or 07:30" value={query} onChange={e=>setQuery(e.target.value)}/></label>
    {!query.trim()&&<div className="tour-chapters" role="group" aria-label="Chapters">
      {groups.map((name,i)=><button key={name} className={colors[i]} aria-pressed={step.group===name}
        onClick={()=>pick(chapters.find(c=>c.group===name))}>{name}</button>)}
    </div>}
    <div className="tour-list">
      <h2>{query.trim()?results.length+' matches':step.group}</h2>
      {results.map(c=><button key={c.id} aria-current={c===step?'step':undefined} onClick={()=>pick(c)}>
        <span>{c.time}</span><strong>{c.title}</strong><Icon name="chevron" size={19}/></button>)}
    </div>
  </Screen>;
}
