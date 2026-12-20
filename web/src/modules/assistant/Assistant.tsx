import { useEffect, useRef, useState } from 'react';
import { android, AppChoice, contactNumber, describeInfo, isInfo, liveActions, needsContact, planRequest, relatedTools, samples, Step, takeRequest, takeAppointment } from '../../core/assistant';
import { record } from '../plans/data';
import { feedback, onStopAll, Priority, useCaption } from '../../core/feedback';
import { navigate,useRoute } from '../../core/nav';
import { getProfile } from '../../core/profile';
import { parseCommand } from '../../core/router';
import { speak, stopSpeaking } from '../../core/speech';
import type { Tool } from '../../core/tools';
import { requestVoiceControl, useVoiceActions, useVoiceState } from '../../core/voice';
import { Button, Card, Field, Note, Screen } from '../../ui/kit';

const timerExample='Check battery then network then set a timer for five minutes';
const appChoices=['first','second','third','fourth','fifth','sixth','seventh','eighth'];

export default function Assistant(){
  const [input,setInput]=useState(''),[message,setMessage]=useState('');
  const {params}=useRoute();
  const [apps,setApps]=useState<AppChoice[]>([]),[suggestions,setSuggestions]=useState<Tool[]>([]);
  const [review,setReview]=useState<Step|null>(null);
  const [busy,setBusy]=useState(false);
  const token=useRef(0),pending=useRef<Step|null>(null),timeout=useRef<number>();
  const {event}=useCaption(),voice=useVoiceState();
  const reply=useRef<HTMLParagraphElement>(null);
  useEffect(()=>{if(message)reply.current?.scrollIntoView({block:'nearest'});},[message]);
  const active=(id:number)=>token.current===id&&!document.hidden&&location.hash.split('?')[0]==='#/assistant'&&feedback.current?.priority!==Priority.DANGER;
  function reset(){
    if(pending.current)record(pending.current,'Discarded');
    token.current++;clearTimeout(timeout.current);pending.current=null;
    setBusy(false);setReview(null);setMessage('');setApps([]);setSuggestions([]);stopSpeaking();
  }
  function say(s:string){
    setMessage(s);
    if(getProfile().speech&&!feedback.current)void speak(s,{interrupt:true});
  }
  function preview(step:Step,info=''){
    if(!active(token.current))return;
    setApps([]);setBusy(false);
    if(needsContact(step)){
      const phone=contactNumber(getProfile().contactPhone);
      if(!phone){say('Set a valid trusted number in Settings first.');return;}
      if(step.kind==='whatsapp'&&!phone.startsWith('+')){say('Include a plus sign and country code in Trusted contact first.');return;}
      step={...step,phone,label:step.label+'. Contact ending in '+phone.slice(-4).split('').join(' ')};
    }
    pending.current=step;setReview(step);
    record(step,'Review started');
    say([info,step.label,'Say confirm action or discard.'].filter(Boolean).join('. '));
    timeout.current=window.setTimeout(()=>{pending.current=null;record(step,'Expired');reset();say('Review expired. Ask again.');},60000);
  }
  function pick(i:number){
    if(apps[i])preview({kind:'app',value:apps[i].pkg,label:'Open '+apps[i].name});
    else if(suggestions[i])navigate('/'+suggestions[i].id);
    else if(apps.length||suggestions.length)say('Choose one of the listed options.');
  }
  async function confirm(){
    const step=pending.current;
    if(!step||!active(token.current)||document.querySelector('dialog[open]'))return;
    pending.current=null;
    reset();
    if(step.kind==='tool'){record(step,'Handed off');navigate('/'+step.value);return;}
    if(needsContact(step)&&step.phone!==contactNumber(getProfile().contactPhone)){record(step,'Discarded');say('Contact changed. Review again.');return;}
    const id=token.current;
    if(step.kind!=='volume'&&voice.on)requestVoiceControl(false);
    setBusy(true);
    try {
      const info=await android.open(step);
      record(step,info?'Changed':'Handed off');
      if(active(id))say(info?'Media volume '+info.volume+'%.':'Handed off to Android. Check the result in the other app.');
    }catch(e){record(step,'Unavailable');if(active(id))say(e instanceof Error?e.message:'Android could not open that action.');}
    finally{if(id===token.current)setBusy(false);}
  }
  async function run(query:string,matchOnly=false){
    reset();setInput('');
    const id=token.current;
    if(!liveActions()||!active(id))return;
    if(!query.trim()||query.length>400||parseCommand(query).kind==='stop'){say('Request discarded.');return;}
    const steps=matchOnly?null:planRequest(query);
    setBusy(true);
    try{
      if(!steps){
        setMessage('Looking for a related tool on this phone…');
        const tools=await relatedTools(query);
        if(!active(id))return;
        setSuggestions(tools);
        say('Offline matches. '+tools.map(t=>t.title).join(', ')+'. Choose first, second or third.');return;
      }
      const info=steps.filter(isInfo);
      let answer='';
      if(info.length){
        const status=await android.status();
        if(!active(id))return;
        answer=info.map(s=>describeInfo(s,status)).join('. ');
        record(info[0],'Read');
      }
      const step=steps[steps.length-1];
      if(isInfo(step)){say(answer+'.');return;}
      if(step.kind==='app'){
        const matches=(await android.findApps({query:step.value!})).apps;
        if(!active(id))return;
        if(!matches.length){say(answer+' No matching launcher app found.');return;}
        if(matches.length>1){
          setApps(matches);
          say([answer,'Choose an app. '+matches.map((a,i)=>(i+1)+'. '+a.name).join('. ')+'. Say choose followed by the number.'].filter(Boolean).join('. '));return;
        }
        preview({...step,value:matches[0].pkg,label:'Open '+matches[0].name},answer);
      }else preview(step,answer);
    }catch{if(active(id))say('This offline check was unavailable. Try one of the examples.');}
    finally{if(id===token.current)setBusy(false);}
  }
  useEffect(()=>{
    const receive=()=>{const q=takeRequest(),event=takeAppointment();if(event)preview(event);else if(q)void run(q);};
    const timer=window.setTimeout(receive,0);
    const clear=()=>{reset();setInput('');};
    const hide=()=>{if(document.hidden)clear();};
    const off=onStopAll(clear);
    window.addEventListener('riri:request',receive);
    document.addEventListener('visibilitychange',hide);
    return ()=>{clearTimeout(timer);clear();off();window.removeEventListener('riri:request',receive);document.removeEventListener('visibilitychange',hide);};
  },[]);
  useEffect(()=>{if(event?.priority===Priority.DANGER)reset();},[event]);
  useEffect(()=>{
    if(params.get('example')==='timer'){reset();setInput(timerExample);}
  },[params]);
  function matchSpoken(q:string){
    const text=q.trim()||input.trim();
    if(!text){say('Describe the tool you want after “find a tool”.');return;}
    void run(text,true);
  }
  useVoiceActions('Phone assistant',[
    {say:['confirm action','approve action','पुष्टि करें'],run:()=>void confirm()},
    {say:['discard','discard action','हटाओ'],run:reset},
    {say:['repeat request'],run:()=>say(message)},
    ...appChoices.map((ordinal,i)=>({say:[ordinal,'choose '+ordinal,'choose '+(i+1),'choose '+['one','two','three','four','five','six','seven','eight'][i]],run:()=>pick(i)})),
    {say:['find a tool','find a tool for','match a tool'],acceptsRest:true,run:matchSpoken},
    {say:['try timer example'],run:()=>void run(timerExample)}
  ]);
  if(!liveActions())return <Screen title="Phone assistant"><Note>Open Riri 5.2 on Android to use this tool.</Note></Screen>;
  return <Screen title="Phone assistant" icon="mic" tone="movement" subtitle="Check your phone or prepare an action.">
    <Card>
      <form className="stack" onSubmit={e=>{e.preventDefault();void run(input);}}>
        <Field label="Your request" value={input} onChange={v=>{if(review||busy||apps.length||suggestions.length)reset();setInput(v);}} placeholder="Battery then open YouTube"/>
        <div className="two-tiles">
          <Button type="submit" kind="primary" disabled={!input.trim()||busy}>Ask Riri</Button>
          <Button icon="mic" onClick={()=>requestVoiceControl(!voice.on)}>{voice.on?'Mute voice':'Voice control'}</Button>
        </div>
        {input.trim()&&<Button disabled={busy} onClick={()=>matchSpoken(input)}>Find a matching tool</Button>}
      </form>
      {message&&<p ref={reply} role="status" className="see-reply" style={{scrollMarginBottom:160}}>{message}</p>}
      {review&&<div className="stack">
        {review.phone&&<strong>Trusted number {review.phone}</strong>}
        {review.kind==='app'&&<p className="small muted">{review.value}</p>}
        <Note>{needsContact(review)?'You choose whether to call or send in the other app.':review.kind==='alarm'||review.kind==='timer'?'Confirming may start the timer or set the alarm immediately.':'Review the action above before continuing.'}</Note>
        <Button kind="primary" onClick={()=>void confirm()}>Confirm action</Button>
        <Button onClick={reset}>Discard</Button>
      </div>}
      {apps.map((a,i)=><Button key={a.pkg+i} label={a.name+' · '+a.pkg} onClick={()=>pick(i)}>{i+1}. {a.name} · {a.pkg}</Button>)}
      {suggestions.map((a,i)=><Button key={a.id} icon={a.icon} onClick={()=>pick(i)}>{a.title}</Button>)}
    </Card>
    <Card>
      <h2>Try a request</h2>
      <Button icon="phone" disabled={busy} onClick={()=>void run(timerExample)}>Battery, network and a five-minute timer</Button>
      <div className="chips">{samples.map(s=><button className="chip" key={s} disabled={busy} onClick={()=>void run(s)}>{s}</button>)}</div>
      <Button disabled={busy} icon="book" onClick={()=>void run('Read printed text and handwritten notes aloud',true)}>Test offline tool matching</Button>
    </Card>
    <Note>Chain up to five steps with “then”. Use phone readings first and one action last. You can also ask to dial your trusted contact or draft a message. Voice control turns off before opening another app.</Note>
    <Button onClick={()=>navigate('/check')}>Device check</Button>
    <Button onClick={()=>navigate('/plans')}>Daily plans and activity</Button>
    <Note>For quicker access, long-press the Riri 5.2 icon, add its home screen widget, or add See with Riri to Android Quick Settings.</Note>
  </Screen>;
}
