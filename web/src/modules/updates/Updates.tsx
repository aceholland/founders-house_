import { Capacitor, registerPlugin } from '@capacitor/core';
import { useEffect, useRef, useState } from 'react';
import { feedback, onStopAll, Priority, useCaption } from '../../core/feedback';
import { speak, stopSpeaking } from '../../core/speech';
import { useVoiceActions } from '../../core/voice';
import { Button, Card, Field, More, Note, Screen, Toggle } from '../../ui/kit';
import { digest, fixture, minutes, quiet, Snapshot, Source, time } from './digest';

interface Timing { from:number; until:number; daily:number }
interface State extends Timing {
  apps: Source[]; granted:boolean; ready:boolean; canRemind:boolean;
  quiet:boolean; headphones:boolean; revision:number;
}
const native = registerPlugin<{
  status():Promise<State>;
  settings(input:{reminders:boolean}):Promise<void>;
  allow(input:{id:string;on:boolean}):Promise<State>;
  off():Promise<State>;
  stop():Promise<void>;
  timing(input:Timing):Promise<State>;
  snapshot(input:{sender:string}):Promise<Snapshot>;
  review(input:{id:string}):Promise<void>;
}>('RiriUpdates');

export default function Updates() {
  const live = Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable('RiriUpdates');
  const [state,setState] = useState<State|null>(null);
  const [result,setResult] = useState<Snapshot|null>(null);
  const [sample,setSample] = useState('');
  const [sender,setSender] = useState('');
  const [error,setError] = useState('');
  const [draft,setDraft] = useState<Timing|null>(null);
  const token = useRef(0);
  const current = useRef<Snapshot|null>(null);
  const talking = useRef(false);
  const {event}=useCaption();

  function clear() {
    token.current++;
    if (talking.current && !feedback.current) stopSpeaking();
    talking.current = false;
    current.current = null;
    setResult(null);
  }
  function stop() {
    clear(); setSender(''); setSample('');
    if (live) void native.stop().catch(()=>{});
  }
  function apply(s:State) {
    if (current.current && (!s.ready || s.revision !== current.current.revision || Date.now()-current.current.at > 60_000)) clear();
    if (s.quiet && talking.current && !feedback.current) { stopSpeaking(); talking.current = false; }
    setState(s);
  }
  useEffect(()=>{if(event && event.priority>=Priority.WARNING)stop();},[event]);
  useEffect(()=>{
    if (!live) return onStopAll(stop);
    let mounted = true;
    const refresh = () => {
      if (document.hidden) { stop(); return; }
      const id = token.current;
      native.status().then(s=>{if(mounted && id===token.current)apply(s);})
        .catch(()=>{ if(mounted) {clear(); setState(null); setError('Android updates unavailable.');} });
    };
    refresh();
    const timer = window.setInterval(refresh,1800);
    const off = onStopAll(stop);
    document.addEventListener('visibilitychange',refresh);
    return ()=>{ mounted=false; clearInterval(timer); off(); document.removeEventListener('visibilitychange',refresh); stop(); };
  },[live]);

  async function action(job:()=>Promise<void|State>) {
    clear(); setSample(''); setError('');
    const id=token.current;
    try {
      const next=await job();
      if(next && Array.isArray(next.apps) && token.current===id) apply(next);
    } catch { if (id===token.current) setError('That update is unavailable. Check access and refresh.'); }
  }
  const chosen=state?.apps.filter(a=>a.allowed)??[];
  const canCheck=!!state?.ready && chosen.length>0;
  const report=state && result ? digest(state.apps,result) : null;
  async function check(read=false) {
    clear(); setSample(''); setError('');
    if (!canCheck || !state) { setError('Enable Android access and choose a source first.'); return; }
    const id=token.current;
    try {
      const fresh=await native.snapshot({sender:sender.trim()});
      const latest=await native.status();
      if(id!==token.current || document.hidden) return;
      apply(latest);
      const age=Date.now()-fresh.at;
      if (!latest.ready || fresh.revision!==latest.revision || age<0 || age>=60_000) {
        setError('Notifications changed. Refresh to check again.');return;
      }
      setResult(fresh); current.current=fresh;
      if(read && !latest.quiet && !feedback.current) {
        talking.current=true;
        await speak('Checked at '+when(fresh.at)+'. Current alerts from the last day only. '+digest(latest.apps,fresh).summary,
          {interrupt:true,force:true});
        if (token.current===id) talking.current=false;
      }
    } catch { if(id===token.current) setError('Cannot read right now. Check Android access.'); }
  }
  useVoiceActions('Updates',[
    {say:['daily digest','read my updates','read notifications','read message summary'],run:()=>void check(true)},
    {say:['refresh updates'],run:()=>void check()},
    {say:['hide updates'],run:stop}
  ]);
  const timing=draft ?? state;
  const when = (at:number) => new Date(at).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
  return <Screen title="Updates" subtitle="Active alerts and your daily digest" icon="sound" tone="hearing">
    <Card>
      <h2 className="card-title">Your last 24 hours</h2>
      <p>Only current notifications posted after you allow each app can appear. Dismissed alerts and items received while locked are excluded. Counts may differ from your inbox.</p>
      {canCheck && <>
        <div className="button-row">
          <Button kind="primary" onClick={()=>void check()}>Check updates</Button>
          <Button icon="sound" disabled={state?.quiet} onClick={()=>void check(true)}>Read counts</Button>
        </div>
        <Field label="Exact sender or title (optional)" value={sender} onChange={v=>{clear();setSender(v);}}/>
        {state?.quiet && <p>Quiet hours are active. Audio is off.</p>}
      </>}
      {!live && <Note>Notification access needs Riri 5.2 on Android. You can still try the sample.</Note>}
      {error && <p role="alert">{error}</p>}
      {report && result && <div>
        <p role="status"><strong>Checked at {when(result.at)}</strong> · {report.summary}</p>
        <p className="muted small">Choose an alert to check its sender first. Text stays in the Android dialog. For private speech, pause media and use a supported headset on Android 13 or later.</p>
        {report.items.map((item,i)=><Button key={item.id} onClick={()=>void action(()=>native.review({id:item.id}))}>
          {i+1}. {chosen.find(a=>a.id===item.source)?.name} · {when(item.at)}
        </Button>)}
        <Button onClick={stop}>Hide updates</Button>
      </div>}
      <button className="btn btn-secondary" type="button" id="updates-sample"
        onClick={()=>{clear();setError('');setSample(fixture(Date.now()));}}>Try sample digest</button>
      {sample && <p id="updates-example" role="status">Example only · {sample} Excluded apps and expired alerts are omitted.</p>}
    </Card>
    {live && state && <Card>
      <h2 className="card-title">Choose apps</h2>
      <p>Android grants broad notification access. Riri starts with all apps off. It keeps temporary references for selected apps and filters text locally on request. Codes, payments and other sensitive alerts may be omitted.</p>
      {state.ready ? <>
        {!state.apps.length && <Note>No supported messaging, calendar or maps apps found.</Note>}
        {state.apps.map(app=><Toggle key={app.id} label={app.name} hint={app.category} checked={app.allowed}
          onChange={on=>void action(()=>native.allow({id:app.id,on}))}/>)}
      </> : <p>{state.granted ? 'Waiting for an unlocked phone and the Android listener.' : 'Notification access is off.'}</p>}
      <div className="button-row">
        {chosen.length>0 && <Button kind="danger" onClick={()=>{stop();setDraft(null);void action(()=>native.off());}}>Turn all apps off</Button>}
        <Button onClick={()=>void action(()=>native.settings({reminders:false}))}>{state.granted?'Revoke in Android settings':'Open notification access'}</Button>
      </div>
      <p className="muted small">Turning apps off clears references and reminders. To remove Android permission, turn off Riri updates in notification access.</p>
    </Card>}
    {canCheck && state && timing && <More title="Daily reminder and quiet hours">
      <p>Choose a time for a silent prompt to open your digest. Android may delay it. Locked phones and quiet hours skip the prompt. No message is read automatically.</p>
      <Toggle label="Daily reminder" checked={timing.daily>=0} onChange={on=>setDraft({...timing,daily:on?540:-1})}/>
      {(['daily','from','until'] as const).map(k=>timing[k]>=0 && <Field key={k} label={k==='daily'?'Reminder time':k==='from'?'Quiet from':'Quiet until'} type="time" value={time(timing[k])}
        onChange={v=>{const t=minutes(v);if(t>=0)setDraft({...timing,[k]:t});}}/>)}
      {timing.daily>=0 && !state.canRemind && <Button onClick={()=>void action(()=>native.settings({reminders:true}))}>Allow reminder notifications</Button>}
      {timing.daily>=0 && quiet(timing.daily,timing.from,timing.until) && <Note>Choose a reminder outside quiet hours.</Note>}
      <Button disabled={timing.daily>=0 && (!state.canRemind || quiet(timing.daily,timing.from,timing.until))}
        onClick={()=>void action(async()=>{const {daily,from,until}=timing;const s=await native.timing({daily,from,until});setDraft(null);return s;})}>Save times</Button>
    </More>}
    <Note>The digest covers permitted alerts only. Calendar entries and travel plans without active notifications are unavailable. Check private content in the original app.</Note>
  </Screen>;
}
