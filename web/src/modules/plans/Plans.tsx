import { useEffect, useRef, useState } from 'react';
import {contactNumber,liveActions,reviewAppointment,showAssistant,takeRoutine} from '../../core/assistant';
import {feedback,onStopAll,Priority,useCaption} from '../../core/feedback';
import {navigate,useRoute} from '../../core/nav';
import {useProfile} from '../../core/profile';
import {commandText} from '../../core/router';
import {speak,stopSpeaking} from '../../core/speech';
import {useVoiceActions} from '../../core/voice';
import {Button,Card,Field,More,Note,Screen,Segmented,Toggle} from '../../ui/kit';
import {privateReading} from '../read/reading';
import {appointmentTime,busyTimes,conflicts,historyOn,keepHistory,loadHistory,outcomes,parseAppointment,preset,replyDraft,Routine,routines,safePlan,storeRoutines,validName} from './data';
import {takeReading} from './handoff';
import {nextSlot} from './data';

export default function Plans(){
  const profile=useProfile(),{event}=useCaption();
  const [rows,setRows]=useState(routines),[name,setName]=useState(''),[commands,setCommands]=useState('');
  const [editing,setEditing]=useState(''),[message,setMessage]=useState('');
  const [title,setTitle]=useState(''),[date,setDate]=useState(''),[clock,setClock]=useState('');
  const [minutes,setMinutes]=useState('30'),[place,setPlace]=useState(''),[source,setSource]=useState('');
  const [calendar,setCalendar]=useState<ReturnType<typeof busyTimes>|null>(null);
  const [topic,setTopic]=useState(''),[body,setBody]=useState(''),[via,setVia]=useState<'sms'|'whatsapp'>('sms');
  const [history,setHistory]=useState(historyOn),[receipts,setReceipts]=useState(loadHistory),[filter,setFilter]=useState('');
  const [preview,setPreview]=useState('');
  const token=useRef(0),last=useRef(-Infinity);
  const picking=useRef(false),pickerExpiry=useRef<number>();
  const fileInput=useRef<HTMLInputElement>(null);
  const {params}=useRoute();
  const appointment=useRef<HTMLDivElement>(null),editor=useRef<HTMLDivElement>(null);
  const steps=safePlan(commands),when=appointmentTime(date,clock),duration=Number(minutes);
  const end=when?when.getTime()+duration*60000:0;
  const count=calendar&&when?conflicts(calendar.times,when.getTime(),end):0;
  const alternative=count&&calendar&&when?nextSlot(calendar.times,when.getTime(),duration):null;
  const phone=contactNumber(profile.contactPhone);
  const danger=event?.priority===Priority.DANGER;
  function tell(text:string){
    setMessage(text);
    if(profile.speech&&!feedback.current)void speak(text,{interrupt:true});
  }
  function show(ref:typeof editor){window.requestAnimationFrame(()=>ref.current?.scrollIntoView({block:'start'}));}
  function closePicker(){
    picking.current=false;clearTimeout(pickerExpiry.current);
  }
  function resetEvent(){
    closePicker();
    token.current++;setCalendar(null);setSource('');setTitle('');setDate('');setClock('');setMinutes('30');setPlace('');
  }
  function clear(){
    // Android hides the WebView while the user chooses an ICS document.
    // Keep the appointment fields for this picker only. Stop from the app,
    // expiry, leaving this route or page destruction discards the draft.
    if(!picking.current||!document.hidden)resetEvent();
    else {token.current++;setCalendar(null);setSource('');}
    setName('');setCommands('');setEditing('');setTopic('');setBody('');setMessage('');setPreview('');
  }
  function openPicker(){
    closePicker();picking.current=true;
    pickerExpiry.current=window.setTimeout(()=>{if(document.hidden)resetEvent();else closePicker();},120000);
  }
  function useAlternative(){
    if(!alternative||danger)return;
    const pad=(n:number)=>String(n).padStart(2,'0');
    setDate([alternative.getFullYear(),pad(alternative.getMonth()+1),pad(alternative.getDate())].join('-'));
    setClock(pad(alternative.getHours())+':'+pad(alternative.getMinutes()));
    tell('Draft moved to '+alternative.toLocaleString()+'. Review it in your calendar before saving.');
  }
  function choose(r:Routine,existing=true){
    setName(r.name);setCommands(r.commands);setEditing(existing?r.name:'');
    show(editor);
    tell('Review '+r.name+'. '+(safePlan(r.commands)?.map(s=>s.label).join('. ')||'Incomplete routine.'));
  }
  useEffect(()=>{
    const off=onStopAll(clear);
    const input=fileInput.current;
    input?.addEventListener('cancel',closePicker);
    window.addEventListener('pagehide',resetEvent);
    const timer=setTimeout(()=>{
      const text=takeReading();
      if(text){
        const extracted=parseAppointment(text);setSource(text);setDate(extracted.date);setClock(extracted.clock);
        show(appointment);tell('Check the day and time from your reading. Enter a title and location.');
      }
    },0);
    return ()=>{token.current++;off();clearTimeout(timer);closePicker();input?.removeEventListener('cancel',closePicker);window.removeEventListener('pagehide',resetEvent);};
  },[]);
  useEffect(()=>{if(params.get('section')==='appointment')show(appointment);},[params]);
  useEffect(()=>{
    function reviewNamed(){
      const wanted=takeRoutine();
      if(!wanted)return;
      const r=routines().find(r=>commandText(r.name)===wanted);
      if(!r?.enabled){setEditing('');setName('');setCommands('');tell('This routine is missing or disabled.');return;}
      choose(r);
    }
    reviewNamed();
    window.addEventListener('riri:routine',reviewNamed);
    return ()=>window.removeEventListener('riri:routine',reviewNamed);
  },[profile.speech]);
  function update(next:Routine[]){
    if(!storeRoutines(next)){tell('Could not save this change. Check the name, storage and twelve routine limit.');return false;}
    setRows(next);return true;
  }
  function save(){
    if(!steps||!validName(name)||danger)return;
    if(update([{name:name.trim(),commands:commands.trim(),enabled:true},...rows.filter(r=>r.name!==editing)])){
      setEditing(name.trim());tell('Saved '+name.trim()+'. Say run routine '+name.trim()+' to review it.');
    }
  }
  function run(){
    if(!steps||danger||performance.now()-last.current<1500)return;
    if(editing&&!rows.find(r=>r.name===editing)?.enabled){tell('Enable the routine first.');return;}
    last.current=performance.now();showAssistant(commands);
  }
  function review(){
    if(danger||!when||!title.trim()||when.getTime()<=Date.now()||!(duration>=1&&duration<=1440)||!Number.isInteger(duration)){
      tell('Enter a title, future date, time and duration.');return;
    }
    if(privateReading(title+' '+place)){tell('Remove private information first.');return;}
    const label='Draft '+title.trim()+', '+when.toLocaleString()+', '+duration+' minutes'+
      (place.trim()?', at '+place.trim():'')+'. '+(count?count+' possible conflict.':'Other calendar events may exist.');
    reviewAppointment({kind:'calendar',label,value:title.trim(),location:place.trim(),starts:when.getTime(),ends:end});
  }
  async function readCalendar(file?:File){
    closePicker();
    if(!file)return;
    const id=++token.current;
    setCalendar(null);
    try{
      if(file.size>1000000)throw new Error();
      const result=busyTimes(await file.text());
      if(id!==token.current)return;
      const overlap=when?conflicts(result.times,when.getTime(),end):0;
      setCalendar(result);tell('Read '+result.times.length+' busy intervals. Skipped '+result.skipped+' unsupported events.'+
        (when?' '+overlap+' overlapping.':'')+(overlap?' Review the conflict or ask for the next time.':''));
    }catch{if(id===token.current)tell('Choose a valid calendar file under one megabyte.');}
  }
  function draft(){
    if(!phone||!body.trim()||privateReading(body)||danger){tell('Check your trusted number and message first.');return;}
    showAssistant(via+' trusted contact '+body.trim());
  }
  function historyChange(value:boolean){
    if(keepHistory(value)){setHistory(value);setReceipts(loadHistory());setPreview('');}
    else tell('Could not update activity storage.');
  }
  useVoiceActions('Daily plans',[
    {say:['use morning example','सुबह का उदाहरण'],run:()=>choose(preset,false)},
    {say:['review steps'],run:()=>tell(steps?.map(s=>s.label).join('. ')||'Add a supported routine first.')},
    {say:['run these steps','ये कदम चलाओ'],run},{say:['save routine','दिनचर्या सहेजो'],run:save},
    {say:['set steps'],acceptsRest:true,run:v=>setCommands(v.slice(0,400))},
    {say:['name routine'],acceptsRest:true,run:v=>setName(v.slice(0,32))},
    {say:['review appointment'],run:review},{say:['review reply'],run:draft},
    {say:['set appointment title'],acceptsRest:true,run:v=>{setTitle(v.slice(0,100));show(appointment);}},
    {say:['set appointment place'],acceptsRest:true,run:v=>{setPlace(v.slice(0,160));show(appointment);}},
    {say:['check conflict','check overlap','next time'],run:()=>tell(!calendar?'Choose a calendar file first.':
      !when?'Choose a date and time.':count+' overlapping in the calendar file.'+(alternative?' Next possible start '+alternative.toLocaleString()+'. Say use next time to update your draft.':''))},
    {say:['use next time'],run:useAlternative},
    {say:['clear appointment'],run:resetEvent},
    {say:['read reply'],run:()=>{if(body&&!privateReading(body))tell(body);}},
    {say:['write reply'],acceptsRest:true,run:v=>setBody(v.slice(0,300))},
    {say:['discard reply'],run:()=>{setBody('');setTopic('');setMessage('');stopSpeaking();}}
  ]);
  if(!liveActions())return <Screen title="Daily plans"><Note>Use Riri 5.2 on Android.</Note></Screen>;
  return <Screen title="Daily plans" icon="route" tone="movement" subtitle="Set up a routine, prepare an appointment or draft a reply.">
    {message&&<p role="status" className="see-reply">{message}</p>}
    <div ref={editor}><Card>
      <h2>Voice routines</h2>
      <Button onClick={()=>choose(preset,false)}>Use morning example</Button>
      <Field label="Routine name" value={name} onChange={v=>setName(v.slice(0,32))} placeholder="Morning"/>
      <Field label="Steps in order" value={commands} onChange={v=>setCommands(v.slice(0,400))} placeholder="Time then battery then open Maps"/>
      <p className="muted small">Separate up to five steps with “then”. Check time, date, battery, volume or network. End with one app, tool, timer, alarm or settings page. Each action gets a fresh review.</p>
      {!!commands&&!steps&&<Note kind="warn">This sequence is unsupported. Try the morning example. A routine cannot include messages or payments.</Note>}
      {steps&&<ol>{steps.map((s,i)=><li key={i}>{s.label} {steps.length>1&&<Button kind="ghost" label={'Skip '+s.label} onClick={()=>{
        setCommands(commands.trim().split(/\s+(?:(?:and )?then|और फिर)\s+/i).filter((_,j)=>j!==i).join(' then '));}}>Skip</Button>}</li>)}</ol>}
      <div className="button-row"><Button disabled={!steps||danger} kind="primary" onClick={run}>Run these steps</Button>
        <Button disabled={!steps||!validName(name)||danger} onClick={save}>{editing?'Update routine':'Save routine'}</Button></div>
      {editing&&<Button onClick={()=>{setEditing('');setName('');setCommands('');setMessage('');}}>New routine</Button>}
      {!!rows.length&&<h3>Saved routines</h3>}
      {rows.map((r,i)=><section key={r.name}>
        <Toggle label={r.name} checked={r.enabled} onChange={on=>update(rows.map((entry,j)=>i===j?{...entry,enabled:on}:entry))}/>
        <div className="button-row"><Button label={'Review '+r.name} onClick={()=>choose(r)}>Review</Button>
          <Button label={'Delete '+r.name} onClick={()=>{if(update(rows.filter(x=>x!==r))&&r.name===editing){setEditing('');setName('');setCommands('');}}}>Delete</Button></div>
      </section>)}
    </Card></div>
    <div ref={appointment}><Card>
      <h2>Appointment</h2>
      {source&&<blockquote>{source}</blockquote>}
      <p className="small muted">Check a reading or enter details in the phone’s time zone, {Intl.DateTimeFormat().resolvedOptions().timeZone}.</p>
      <Field label="Appointment title" value={title} onChange={v=>setTitle(v.slice(0,100))}/>
      <Field type="date" label="Date" value={date} onChange={setDate}/>
      <Field type="time" label="Start time" value={clock} onChange={setClock}/>
      <Field label="Duration in minutes" type="number" value={minutes} onChange={setMinutes}/>
      <Field label="Place" value={place} onChange={v=>setPlace(v.slice(0,160))}/>
      <label className="field">Check a calendar file (.ics)
        <input ref={fileInput} type="file" accept=".ics,text/calendar" onClick={openPicker}
          onChange={e=>{void readCalendar(e.target.files?.[0]);e.target.value='';}}/></label>
      <p className="muted small">Checks busy times in the selected file, including all-day dates, phone time, UTC and India time. Repeating events and unsupported time zones are skipped. Titles and addresses from the file stay private.</p>
      {calendar&&<div aria-live="polite"><Note kind={count?'warn':'info'}>{calendar.times.length} checked · {calendar.skipped} skipped · {when?count+' overlapping':'Choose a date and time'}</Note></div>}
      {alternative&&<><p>Next possible start in this file · {alternative.toLocaleString()}. Other events may be missing.</p>
        <Button disabled={danger} onClick={useAlternative}>Use next time</Button></>}
      <div className="button-row"><Button icon="check" onClick={review}>Review appointment</Button><Button onClick={resetEvent}>Clear appointment</Button></div>
      <p>Your calendar app completes the save.</p>
    </Card></div>
    <Card>
      <h2>Reply to a trusted contact</h2>
      {!phone&&<Button onClick={()=>navigate('/settings?section=contact')}>Set trusted contact</Button>}
      <Field label="Topic for a suggested reply" value={topic} onChange={v=>{setTopic(v.slice(0,180));setBody('');}}/>
      <div className="chips">{(['brief','formal','casual'] as const).map(style=><button className="chip" key={style}
        onClick={()=>setBody(replyDraft(topic,style,profile.language==='hi-IN'))}>{style}</button>)}</div>
      <Field label="Edit reply" value={body} onChange={v=>setBody(v.slice(0,300))}/>
      <Segmented value={via} onChange={setVia} options={[{label:'SMS',value:'sms'},{label:'WhatsApp',value:'whatsapp'}]} label="Message app"/>
      <div className="button-row"><Button disabled={!body||privateReading(body)} onClick={()=>void speak(body,{force:true,interrupt:true})}>Read reply</Button>
        <Button disabled={!phone||!body||privateReading(body)||danger} onClick={draft}>Review reply</Button>
        <Button onClick={()=>{setTopic('');setBody('');setMessage('');stopSpeaking();}}>Discard reply</Button></div>
      <Note>Only your messaging app can send the final text. Private or unsupported requests may be declined.</Note>
    </Card>
    <Card>
      <h2>Activity</h2>
      <Toggle label="Keep action history" checked={history} onChange={historyChange}
        hint="Save only category, time and review outcome for seven days, up to 32 entries. Turning this off erases the log."/>
      {history&&<>
        <label className="field">Filter outcomes<select value={filter} onChange={e=>setFilter(e.target.value)}><option value="">All outcomes</option>
          {outcomes.map(o=><option key={o}>{o}</option>)}</select></label>
        <p>Handed off means Android accepted the request. Check the other app for completion.</p>
        {receipts.length===0&&<p>No activity recorded.</p>}
        {receipts.filter(r=>!filter||r.outcome===filter).map((r,i)=><div key={i}>
          <p>{r.label} · {r.outcome} · {new Date(r.at).toLocaleString()}</p>
          <Button kind="ghost" onClick={()=>setPreview('Riri 5.2. Category '+r.label+'. Stage '+r.outcome+'. Please check the behavior of this action.')}>Preview issue report</Button></div>)}
        {preview&&<p role="status">{preview} Nothing sent.</p>}
      </>}
    </Card>
    <More title="More tools"><Button onClick={()=>navigate('/checkin')}>Check-ins</Button><Button onClick={()=>navigate('/updates')}>My updates</Button>
      <Button onClick={()=>navigate('/errands')}>Errands</Button><Button onClick={()=>navigate('/reports')}>Reports</Button></More>
  </Screen>;
}
