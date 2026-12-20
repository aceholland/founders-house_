import {useEffect,useRef,useState} from 'react';
import {android,describeInfo,isInfo,liveActions,planRequest} from '../../core/assistant';
import {announce,feedback,onStopAll,Priority,useCaption} from '../../core/feedback';
import {useVoiceActions} from '../../core/voice';
import {useProfile} from '../../core/profile';
import {speak,stopSpeaking} from '../../core/speech';
import {recentSignals,type Signal} from '../../core/context5';
import {navigate,useRoute} from '../../core/nav';
import {Button,Card,Note,Screen,More} from '../../ui/kit';
import {Icon} from '../../ui/Icon';
import {allowedRequest,groundPlan,matchesFor,needsLiveCheck,presets,promptFor,readProposal,steps,type Tool} from './planner';
import {beginJourney,engine,GIG,hasEngine,SHA,SIZE,takeGoal,type ModelState} from './session';

const example='Check an accessible entrance, talk at reception and read the appointment slip.';
const studyExample='Why do we see lightning before we hear thunder?';
const gb=(n:number)=>(n/GIG).toFixed(2)+' GB';
function modelError(e:unknown){
  const message=e instanceof Error?e.message:'';
  return message.length<160&&message&&!/[\\/:@]/.test(message)?message:'Gemma is unavailable. You can still use the built-in routines.';
}
type Proposal={tools:Tool[],origin:Parameters<typeof beginJourney>[1]};
export default function Companion(){
  const profile=useProfile(), {event}=useCaption();
  const [model,setModel]=useState<ModelState|null>(null);
  const [input,setInput]=useState(''),[reply,setReply]=useState('');
  const [plan,setPlan]=useState<Proposal|null>(null);
  const [busy,setBusy]=useState(false),[copying,setCopying]=useState(false);
  const [progress,setProgress]=useState(0),[deleting,setDeleting]=useState(false);
  const {params}=useRoute();
  const modelFirst=params.get('model')==='1',studyFirst=params.get('mode')==='study';
  const [pendingKind,setPendingKind]=useState<'plan'|'answer'|'test'>('plan');
  const [slow,setSlow]=useState(false);
  const importCard=useRef<HTMLDivElement>(null);
  const [notice,setNotice]=useState(''),[context,setContext]=useState<Signal[]>([]);
  const [source,setSource]=useState('');
  const token=useRef(0),active=useRef(false),importing=useRef(false),mounted=useRef(false);
  const result=useRef<HTMLDivElement>(null);
  const storageNeeded=SIZE+536870912;
  const danger=event?.priority===Priority.DANGER;
  const available=hasEngine();
  const load=async()=>{
    if(!available)return null;
    try{
      const next=await engine.status();
      if(mounted.current)setModel(next);
      return next;
    }catch{
      if(mounted.current)setNotice('Model status unavailable. Routines still work.');
      return null;
    }
  };
  function stop(){
    token.current++;
    if(active.current || importing.current)void engine.stop().catch(()=>{});
    active.current=false;importing.current=false;
    setBusy(false);setSlow(false);setCopying(false);setContext([]);setSource('');setPlan(null);setReply('');
    if(!feedback.current)stopSpeaking();
  }
  function change(value:string){
    stop();setInput(value.slice(0,600));setDeleting(false);
  }
  function say(text:string){
    setReply(text);
    if(!feedback.current&&profile.speech)void speak(text,{interrupt:true});
  }
  function propose(tools:Tool[],origin:Proposal['origin']){
    setPlan({tools,origin});
    say('Review '+tools.map(id=>steps[id][0]).join(', then ')+'. Say start my plan or edit the request.');
  }
  function fallback(goal:string){
    const tools=matchesFor(goal,liveActions());
    if(tools.length)propose(tools,'Offline match');
    else say('I could not match that goal. Try one of the example routines.');
  }
  function useLocal(){
    if(!busy||pendingKind!=='plan'||danger||document.hidden||!allowedRequest(input)||needsLiveCheck(input))return;
    stop();setNotice('Used local matches. Review each step before starting.');fallback(input);
  }
  useEffect(()=>{
    if(!busy)return;
    const timer=setTimeout(()=>setSlow(true),4500);
    return ()=>clearTimeout(timer);
  },[busy]);
  async function run(raw:string,kind:'plan'|'answer'|'test'='plan',snapshot=recentSignals()){
    if(active.current||importing.current||feedback.current?.priority===Priority.DANGER)return;
    const goal=raw.trim();
    setNotice('');
    if(!allowedRequest(goal)){change('');say('Describe a task without private details, emergency requests or payments.');return;}
    change(kind==='test'&&input.trim()?input:goal);
    setPendingKind(kind);
    if(needsLiveCheck(goal)){say('Riri cannot decide when to move or cross. For camera observations, open Live vision.');return;}
    const validSignals=snapshot.filter(s=>performance.now()-s.at<4500&&!s.urgent);
    const epoch=++token.current;
    const valid=()=>epoch===token.current&&mounted.current&&!document.hidden&&feedback.current?.priority!==Priority.DANGER;
    active.current=true;setBusy(true);
    try{
      // Simple read-only phone queries are deterministic and do not load the LLM.
      const exact=planRequest(goal);
      if(liveActions()&&kind==='plan'&&exact?.length&&exact.every(isInfo)){
        const status=await android.status();
        if(valid()){
          setSource('Phone status');say(exact.map(s=>describeInfo(s,status)).join('. '));
        }
        return;
      }
      const state=await load();
      if(!valid())return;
      if(!state?.installed){
        if(kind==='plan')fallback(goal);
        else say('Import Gemma 4 E4B first to use offline questions. Your question stays here while you choose the file.');
        return;
      }
      const lang=profile.language==='hi-IN'?'Hindi':'English';
      const prompt=kind==='test'?'Reply with exactly the single word Chennai. Nothing else.':
        kind==='answer'?'Answer this study question in '+lang+' using at most 55 words. Admit uncertainty. Never claim to see, act, or give medical, navigation, legal, emergency or payment advice. Question: '+JSON.stringify(goal):
        promptFor(goal,validSignals,liveActions(),lang);
      if(kind==='plan')setContext(validSignals);
      const {text}=await engine.ask({prompt});
      if(!valid())return;
      if(kind==='test'){
        setSource('Gemma 4 E4B · offline check');
        say(/^chennai[.!]?$/i.test(text.trim())?'Model check passed. Received Chennai.':'Unexpected model response. The model check did not pass.');
      }else if(kind==='answer'){
        const answer=text.trim().slice(0,850);
        if(!answer||!allowedRequest(answer.slice(0,600))||/https?:|upi:|[<>]|(?:\d[ -]*){9,}/i.test(answer)){
          say('No suitable answer. Try rephrasing the question.');return;
        }
        setSource('Gemma 4 E4B · generated answer, check facts');
        say(answer);
      }else{
        const proposed=readProposal(text,liveActions());
        if(proposed){
          const checked=groundPlan(goal,proposed.tools,liveActions());
          if(checked.join()!==proposed.tools.join())setNotice('Adjusted the suggested tools to match your request. Check their order before starting.');
          propose(checked,'Gemma 4 E4B');
        }
        else {setNotice('Gemma did not produce a supported plan. Using local matches.');fallback(goal);}
      }
    }catch(e){
      if(!valid())return;
      if(kind==='plan'){setNotice(modelError(e));fallback(goal);}
      else say(modelError(e));
    }finally{
      if(epoch===token.current){active.current=false;setBusy(false);}
    }
  }
  function start(){
    if(!plan||active.current||danger||document.hidden)return;
    beginJourney(plan.tools,plan.origin);
  }
  const receive=useRef(run);receive.current=run;
  useEffect(()=>{
    mounted.current=true;
    const pending=()=>{
      const data=takeGoal();
      if(!data)return;
      if(active.current||importing.current){setNotice('Wait for the current request or cancel it before asking again.');return;}
      void receive.current(data.goal,data.kind,data.observations);
    };
    const timer=setTimeout(()=>{pending();if(!active.current)void load();},0);
    window.addEventListener('riri:plan',pending);
    let done=false;
    const sub=available?engine.addListener('progress',p=>{if(!done&&p.total>0)setProgress(Math.min(100,Math.floor(p.bytes*100/p.total)));}).catch(()=>null):null;
    const off=onStopAll(()=>{
      // Android temporarily hides the WebView while its file picker is open.
      if(importing.current&&document.hidden)return;
      change('');setNotice('');
    });
    return ()=>{
      mounted.current=false;done=true;clearTimeout(timer);off();
      window.removeEventListener('riri:plan',pending);
      void sub?.then(handle=>handle?.remove()).catch(()=>{});
      token.current++;
      if((active.current||importing.current)&&available)void engine.stop().catch(()=>{});
      active.current=false;importing.current=false;
    };
  },[]);
  useEffect(()=>{if(danger){stop();setInput('');}},[danger]);
  useEffect(()=>{if(reply)result.current?.scrollIntoView({block:'nearest'});},[reply]);
  async function install(){
    if(!available||importing.current||active.current||danger||document.hidden)return;
    if(model?.installed){say('Gemma is already installed. Say test Gemma for an offline check.');return;}
    if(!model||model.freeBytes<storageNeeded){
      say(model?'Leave 4.2 GB free after saving the download. Then check storage again.':'Check available storage first.');return;
    }
    change(allowedRequest(input)?input:'');setNotice('');setProgress(0);setCopying(true);importing.current=true;
    importCard.current?.scrollIntoView({block:'start'});
    const id=++token.current;
    try{
      const saved=await engine.importModel();
      if(token.current!==id)return;
      const status=saved.installed?'Model verified. Try the offline check.':'Import cancelled.';
      setNotice(status);
      if(profile.speech&&!feedback.current&&!document.hidden)void speak(status,{interrupt:true});
    }catch(e){if(token.current===id)setNotice(modelError(e));}
    finally{if(token.current===id){importing.current=false;setCopying(false);void load();}}
  }
  async function remove(){
    setDeleting(false);change('');
    try{await engine.removeModel();setNotice('Private model copy removed.');}
    catch(e){setNotice(modelError(e));}
    void load();
  }
  useVoiceActions('Task planner',[
    {say:['make a plan','plan this'],acceptsRest:true,run:q=>void run(q||input)},
    {say:['study question'],acceptsRest:true,run:q=>void run(q||input,'answer')},
    {say:['use study example'],run:()=>change(studyExample)},
    {say:['import gemma file','import gemma','choose model file'],run:()=>void install()},
    {say:['use local matches','use offline plan'],run:useLocal},
    {say:['start my plan','मेरी योजना शुरू करो'],run:start},
    {say:['discard plan'],run:()=>change('')},
    {say:['test gemma'],run:()=>void run('Model check','test')},
    {say:['repeat answer'],run:()=>{if(reply)announce(reply);}},
    ...presets.map(p=>({say:[p.label],run:()=>{change(p.prompt);propose(p.tools,'Routine');}}))
  ]);
  const locked=busy||copying||danger;
  const setup=(<div ref={importCard}><Card>
      <h2>Gemma 4 E4B</h2>
      {!available?<><Button disabled icon="download">Import Gemma file</Button><Note>Open Riri 5.3 on Android to choose your model file. Import is unavailable in this preview.</Note></>:<>
        <p role="status">{model?.installed?'Verified model on this phone':model?'Model not imported':notice?'Unable to check model status':'Checking storage…'}</p>
        <p>Optional offline planning and study questions. This language model receives text and short labels. Camera alerts run separately.</p>
        {model&&<p className="small muted">{gb(model.freeBytes)} free storage · {gb(model.availableBytes)} available memory</p>}
        {!model?.installed&&!copying&&<>
          <p>Copy <strong>gemma-4-E4B-it.litertlm</strong> to Downloads. Pick the file below. Riri verifies and saves a private {gb(SIZE)} copy.</p>
          <Button icon="download" kind="primary" disabled={locked||!model||model.freeBytes<storageNeeded} onClick={()=>void install()}>Import Gemma file</Button>
          {model&&model.freeBytes<storageNeeded&&<Note kind="warn">Leave 4.2 GB free after copying the download to your phone.</Note>}
          {(!model||model.freeBytes<storageNeeded)&&<Button disabled={locked} onClick={()=>void load()}>Check storage again</Button>}
        </>}
        {copying&&<><p role="status">{progress===100?'Finishing verification…':'Import and verification · '+progress+'%'}</p>
          <progress value={progress} max={100} aria-label="Model import progress"/>
          <p className="small muted">Keep Riri open until the file check finishes.</p>
          <Button onClick={stop}>Cancel import</Button></>}
        {model?.installed&&<><Button disabled={locked} onClick={()=>void run('Model check','test')}>Run Gemma check</Button>
          {!deleting?<Button kind="ghost" disabled={locked} onClick={()=>setDeleting(true)}>Remove model</Button>:
          <><Button kind="danger" disabled={locked} onClick={()=>void remove()}>Confirm removal</Button>
            <Button onClick={()=>setDeleting(false)}>Keep model</Button></>}</>}
        <More title="Verify the file"><p>LiteRT-LM · Android · SHA-256</p><code style={{overflowWrap:'anywhere'}}>{SHA}</code></More>
      </>}
    </Card></div>);
  return <Screen title="Task planner" icon="route" tone="touch" subtitle="One request can connect several tools.">
    {modelFirst&&setup}
    <Card className="goal-card">
      <label className="field"><span>What would you like to do?</span>
        <textarea rows={3} maxLength={600} value={input} placeholder={studyFirst?studyExample:example} disabled={locked}
          autoComplete="off" onChange={e=>change(e.target.value)}/></label>
      <div className="button-row">
        <Button icon="route" kind="primary" disabled={locked||!input.trim()} onClick={()=>void run(input)}>Make a plan</Button>
        {(model?.installed||available)&&<Button disabled={locked||!input.trim()} onClick={()=>void run(input,'answer')}>Study question</Button>}
        {!input&&<Button disabled={locked} onClick={()=>change(example)}>Use example</Button>}
        {!input&&available&&<Button disabled={locked} onClick={()=>change(studyExample)}>Use study example</Button>}
      </div>
      <p className="muted small">{model?.installed?'Gemma 4 E4B · On this phone. Study questions can give incorrect answers. Say “Ask Gemma” followed by a question.':'Built-in routines work offline. Import Gemma for flexible planning and study questions.'} Say “Plan with Riri” followed by your goal.</p>
      <p className="muted small">Planning can use recent sensor labels. Opening a plan pauses other tools. Never use it to decide when to cross or move.</p>
      {busy&&<><p role="status">{slow?'Still working offline. The first answer can take longer while Gemma loads.':'Preparing on this phone…'}</p>
        {pendingKind==='plan'&&matchesFor(input,liveActions()).length>0&&<Button onClick={useLocal}>Use local matches</Button>}
        <Button onClick={stop}>Cancel request</Button></>}
      <div ref={result} aria-live="polite">
        {reply&&<p className="see-reply">{reply}</p>}
        {reply&&pendingKind==='answer'&&available&&model&&!model.installed&&allowedRequest(input)&&
          <Button onClick={()=>importCard.current?.scrollIntoView({block:'start'})}>Show model setup</Button>}
        {(source||plan)&&<p className="small">{source||plan?.origin}</p>}
        {context.length>0&&<p className="small muted">Inputs from the previous session · {context.map(s=>s.channel).join(', ')}. These are no longer live.</p>}
      </div>
      {plan&&<><ol className="v5-steps">{plan.tools.map(id=><li key={id}><strong>{steps[id][0]}</strong><p>{steps[id][1]}</p></li>)}</ol>
        <Button icon="play" kind="primary" disabled={locked} onClick={start}>Start my plan</Button></>}
      {!!input&&!busy&&<Button kind="ghost" onClick={()=>change('')}>Clear request</Button>}
      {!!notice&&<Note>{notice}</Note>}
    </Card>
    <section className="stack"><h2>Ready-made routines</h2>
      {presets.map(p=><button className="pref-link" key={p.label} disabled={locked}
        onClick={()=>{change(p.prompt);propose(p.tools,'Routine');window.scrollTo(0,0);}}>
        <span className="orb blush"><Icon name={steps[p.tools[0]][2]}/></span>
        <span>{p.label}<small>{p.tools.map(id=>steps[id][0]).join(' → ')}</small></span><Icon name="chevron"/></button>)}
    </section>
    {liveActions()&&<Button icon="phone" onClick={()=>navigate('/assistant')}>Phone assistant</Button>}
    {!modelFirst&&setup}
  </Screen>;
}
