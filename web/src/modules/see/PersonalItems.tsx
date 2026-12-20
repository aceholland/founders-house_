import { RefObject, useEffect, useRef, useState } from 'react';
import { feedback, onStopAll } from '../../core/feedback';
import { useVoiceActions } from '../../core/voice';
import { exampleInput, isRehearsal, nextPose, onRehearsalChange } from '../../core/rehearsal';
import { Button, Card, Note, Toggle } from '../../ui/kit';
import { rememberObservation } from '../scene/memory';
import { centerFeatures, closest, Examples, Item, itemName, labels, loadItems, MatchGate, similarity, writeItems } from './items';

interface Props{
  video:RefObject<HTMLVideoElement>; running:boolean; steady:boolean; blocked:boolean;
  memory:boolean; place:string; say:(text:string,explicit?:boolean)=>void;
  teaching:(active:boolean)=>void;
}
export function PersonalItems(props:Props){
  const [items,setItems]=useState(loadItems);
  const walletSample=exampleInput()==='wallet';
  const [label,setLabel]=useState<Item>(walletSample?'wallet':'keys');
  const [samples,setSamples]=useState<number[][]>([]);
  const [enabled,setEnabled]=useState(false);
  const [message,setMessage]=useState('');
  const [working,setWorking]=useState(false);
  const [teaching,setTeaching]=useState(false);
  const rehearsal=isRehearsal();
  const ref=useRef<HTMLDetailsElement>(null),serial=useRef(0),busy=useRef(false);
  const gate=useRef(new MatchGate()),last=useRef({label:'',at:-Infinity});
  const current=useRef(props);current.current=props;
  const available=Object.keys(items).length>0;
  function tell(text:string){setMessage(text);props.say(text);}
  function clear(){
    serial.current++;busy.current=false;gate.current.reset();
    setWorking(false);setTeaching(false);setSamples([]);setEnabled(false);setMessage('');
    last.current={label:'',at:-Infinity};
  }
  useEffect(()=>{const off=onStopAll(clear);return ()=>{serial.current++;off();};},[]);
  useEffect(()=>onRehearsalChange(()=>{if(isRehearsal()!==rehearsal){clear();setItems(loadItems());}}),[rehearsal]);
  useEffect(()=>{props.teaching(teaching);return ()=>props.teaching(false);},[teaching,props.teaching]);
  useEffect(()=>{if(!props.running||props.blocked)clear();},[props.running,props.blocked]);
  useEffect(()=>{if(!props.steady)gate.current.reset();},[props.steady]);
  function choose(name:string){
    const value=itemName(name);
    if(ref.current)ref.current.open=true;
    if(!value){tell('Choose '+labels.join(', ')+'.');return;}
    clear();setLabel(value);setTeaching(true);
    tell('Center your '+value+'. Say capture view three times from slightly different angles. Only numerical features are kept.');
  }
  function watch(v:boolean){
    clear();
    if(!props.running||!available){tell('Start the camera and save an item first.');return;}
    setEnabled(v);tell(v?'Scanning the center for your saved items. Hold steady.':'Personal item matching off.');
  }
  async function scan(teaching:boolean){
    const video=props.video.current;
    if(!props.running||!video||props.blocked){if(teaching)tell('Start the camera first.');return;}
    if(busy.current||feedback.current){
      if(teaching&&!feedback.current)tell('Processing the previous view. Wait a moment.');
      if(teaching&&feedback.current)setMessage('Wait for the warning to finish, then capture again.');
      return;
    }
    if(teaching){setEnabled(false);setTeaching(true);}
    const id=++serial.current;
    const active=()=>serial.current===id&&current.current.running&&!current.current.blocked&&!document.hidden&&!feedback.current&&!!video.srcObject;
    busy.current=true;
    if(teaching)setWorking(true);
    try{
      const v=await centerFeatures(video,active);
      if(!active())return;
      if(teaching){
        if(!v){tell('No clear view. Improve the light and center the item.');return;}
        if(samples.some(s=>similarity(v,s)>.99999)){tell('Same view. Turn the item slightly.');return;}
        if(samples.length&&!samples.some(s=>similarity(v,s)>.46)){tell('That view looks different. Center the same object.');return;}
        const views=[...samples,v];
        setSamples(views);
        if(rehearsal && label==='wallet')nextPose();
        if(views.length<3)tell('View '+views.length+' saved for this session. '+(rehearsal?'Say capture view for the next sample.':'Change the angle a little.'));
        else tell('Three views ready. Say save item to keep the features '+(rehearsal?'for this practice session':'on this phone')+' or discard views.');
        return;
      }
      if(!current.current.steady)return;
      const now=performance.now();
      const matched=gate.current.update(v?closest(v,items):undefined,now);
      if(!matched)return;
      const {place,memory,say}=current.current;
      const result=memory&&place.trim()?rememberObservation([matched],place):null;
      if(!result?.ok && matched===last.current.label && now-last.current.at<18000)return;
      last.current={label:matched,at:now};
      const text='Possible '+matched+' in the center. Check the item.'+(result?.ok?' Saved a camera suggestion at '+place+'.':'');
      setMessage(text);say(text,false);
    }catch{if(active()){setEnabled(false);tell('Visual item matching unavailable. You can still save a spoken note.');}}
    finally{if(id===serial.current){busy.current=false;setWorking(false);}}
  }
  const next=useRef(()=>scan(false));next.current=()=>scan(false);
  useEffect(()=>{
    if(!enabled||!props.running||props.blocked||!props.steady)return;
    const timer=setInterval(()=>void next.current(),1050);
    return ()=>clearInterval(timer);
  },[enabled,props.running,props.blocked,props.steady]);
  function store(){
    if(samples.length!==3||!props.running||props.blocked)return;
    const updated={...items,[label]:samples};
    if(!writeItems(updated)){tell('Storage unavailable. No change.');return;}
    clear();setItems(updated);setEnabled(true);
    tell('Saved '+label+'. Hold still to look for a match. Check each suggestion.');
  }
  function remove(key:Item){
    const updated:Examples={...items};delete updated[key];
    if(!writeItems(updated)){tell('Unable to delete item.');return;}
    clear();setItems(updated);tell('Removed the '+key+' examples. Saved observations are separate in Remember.');
  }
  useVoiceActions('',[
    {say:['teach item','teach my','teach riri my','teach riri','learn my'],acceptsRest:true,run:choose},
    {say:['capture view','capture item','capture next view','take a picture'],run:()=>{if(samples.length<3)void scan(true);else tell('Three views ready. Say save item or discard views.');}},
    {say:['save item','save examples','save my item'],run:store},{say:['discard views','discard examples'],run:()=>{clear();props.say('Views discarded.');}},
    {say:['look for my items','match items'],run:()=>watch(true)},
    {say:['disable item matching'],run:()=>watch(false)}
  ]);
  return <details ref={ref} className="original-tools" open={walletSample||undefined}>
    <summary>My items · {enabled?'Matching':available?'Saved examples':'Teach Riri'}</summary>
    <Card>
      <p>{walletSample?'Enable Remember steady scenes and name your place, then capture three views. Each capture shows the next wallet angle. Save the examples and hold steady for a match.':'Fill the center of the camera with one object. Capture three angles against different backgrounds. Keep faces and private documents out of view.'}</p>
      <Note>Experimental. Similar colors or backgrounds can cause mistakes. {rehearsal?'Examples stay in this practice session only.':'Saving keeps numerical features on this phone until removed.'} Photos are discarded.</Note>
      <div className="chips">{labels.map(value=><button key={value} className="chip" aria-pressed={label===value} onClick={()=>choose(value)}>{value===label?'✓ ':''}{value}</button>)}</div>
      {message&&<p role="status">{message}</p>}
      {props.running&&samples.length<3&&<Button disabled={working||props.blocked} onClick={()=>void scan(true)}>Capture view {samples.length+1} of 3 · {label}</Button>}
      {samples.length===3&&<Button kind="primary" onClick={store}>{items[label]?'Replace':'Save'} {label} examples</Button>}
      {teaching&&<Button onClick={clear}>Discard views</Button>}
      {props.running&&available&&<Toggle label="Look for my items" checked={enabled} onChange={watch} hint="Hold steady for several seconds. To log a possible sighting, also enable Remember steady scenes and set your current place."/>}
      {labels.filter(k=>items[k]).map(k=><Button key={k} onClick={()=>remove(k)}>Remove {k} examples</Button>)}
    </Card>
  </details>;
}
