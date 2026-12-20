import { useState } from 'react';
import { liveActions } from '../../core/assistant';
import { announce } from '../../core/feedback';
import { useProfile } from '../../core/profile';
import { useVoiceActions } from '../../core/voice';
import { Button, Card, Field, Note, Pill, Screen, Segmented } from '../../ui/kit';
import { acknowledge, clearHistory, end, getCheckIns, parsePlace, RADIUS, SNOOZES, snooze, startBattery, startCheckIn, startPlace, useCheckIns } from './session';

function localTime(at: number) {
  return new Date(at).toLocaleTimeString(undefined,{ hour:'numeric',minute:'2-digit', timeZoneName:'short' });
}
function timing(options: number[]) {
  return options.map(m => ({value:String(m), label:m+' min'}));
}
const intervals = [[1,'one'],[5,'five'],[15,'fifteen'],[30,'thirty'],[60,'sixty']] as const;

export default function CheckIn() {
  const {personal,place,battery,history} = useCheckIns();
  const p = useProfile();
  const [minutes,setMinutes] = useState('15');
  const [duration,setDuration] = useState('30');
  const [name,setName] = useState('');
  const [mode,setMode] = useState('here');
  const [lat,setLat] = useState('');
  const [lon,setLon] = useState('');
  const target = parsePlace(lat,lon);
  const needsTarget = mode==='point' && !target;
  const supportsBattery = liveActions();
  function status() {
    const {personal,place,battery,history} = getCheckIns();
    announce([
      personal && (personal.waiting ? (personal.snoozes<SNOOZES?'Check in now. Say I am okay or snooze.':'Check in now. Say I am okay.') : 'Check in at '+localTime(personal.due)+'.'),
      place && 'Place alert. '+place.detail,
      battery && battery.detail,
      !personal && !place && !battery && 'No reminders active.',
      history[0]?.message
    ].filter(Boolean).join(' '));
  }
  function beginPlace() {
    if (needsTarget || !name.trim()) { announce('Enter a place name and a valid target first.'); return; }
    startPlace(name,Number(duration),mode==='point'?target:undefined);
    setName(''); setLat(''); setLon(''); setMode('here');
  }
  useVoiceActions('Check-ins',[
    {say:['reminder status','check in status'],run:status},
    ...(personal?.waiting ? [
      {say:['I am okay',"I'm okay",'check in now'],run:()=>{acknowledge();status();}},
      ...(personal.snoozes<SNOOZES?[{say:['snooze','snooze five minutes'],run:()=>{snooze(); status();}}]:[])
    ]:[]),
    ...(personal ? [{say:['clear check in','clear check-in'],run:()=>{end('personal');status();}}] :
      [{say:['start check in','start check-in'],run:()=>{startCheckIn(Number(minutes));status();}},
       ...intervals.map(([n,word])=>({
         say:[n,word].map(amount=>'check in after '+amount+(n===1?' minute':' minutes')),
         run:()=>{startCheckIn(n);status();}
       }))]),
    ...(place ? [{say:['clear place alert'],run:()=>{end('place');status();}}] : [
      {say:['name place'],acceptsRest:true,run:(rest:string)=>{
        if (!rest) {announce('Say name place and a name.');return;}
        setName(rest.slice(0,50)); announce('Say use my location for place alert to track while Riri is open for '+duration+' minutes.');
      }},
      {say:['use my location for place alert'],run:()=>{beginPlace();if (getCheckIns().place) status();}}
    ]),
    ...(battery ? [{say:['clear battery cue'],run:()=>{end('battery');status();}}] :
      supportsBattery?[{say:['enable battery cue'],run:()=>{startBattery();status();}}]:[])
  ]);
  return <Screen title="Check-ins" subtitle="Personal reminders while Riri is open" icon="bell" tone="touch">
    <Note>Reminders work across Riri screens. Locking your phone, leaving Riri or pressing Stop all cancels them. Nothing is sent to anyone.</Note>
    {!p.vibration && <Note>Vibration is off. Turn on vibration in Settings to feel these cues.</Note>}
    <div role="status">{history[0]?.message}</div>
    <Card tone="touch">
      <h2>Personal check-in</h2>
      {personal ? <>
        <Pill kind={personal.waiting?'warn':'live'}>{personal.waiting?'Time to check in':'Due at '+localTime(personal.due)}</Pill>
        {personal.waiting && <>
          <p>Reply by {localTime(personal.due+5*60_000)}. An unanswered check-in simply expires.</p>
          <Button kind="primary" big onClick={acknowledge}>I’m okay</Button>
          {personal.snoozes<SNOOZES && <Button onClick={snooze}>Snooze 5 minutes · {SNOOZES-personal.snoozes} left</Button>}
        </>}
        <Button kind="ghost" onClick={()=>end('personal')}>Clear check-in</Button>
      </> : <>
        <p>Choose when to check in. You have five minutes to reply, with up to two snoozes.</p>
        <Segmented label="Check in after" value={minutes} options={timing(intervals.map(([n])=>n))} onChange={setMinutes}/>
        <Button kind="primary" onClick={()=>startCheckIn(Number(minutes))}>Check in after {minutes} {minutes==='1'?'minute':'minutes'}</Button>
      </>}
    </Card>
    <Card tone="hearing">
      <h2>Place alert</h2>
      {place ? <>
        <h3>{place.name}</h3>
        <p role="status">{place.detail}</p>
        <p className="muted">Ends at {localTime(place.until)} or on arrival.</p>
        <Button onClick={()=>end('place')}>Clear place alert</Button>
      </> : <>
        <p>Mark this spot to hear when you return, or enter a destination. First move outside the area. Riri needs two accurate readings inside {RADIUS} metres to alert you.</p>
        <Field label="Place name" value={name} onChange={s=>setName(s.slice(0,50))} placeholder="Library entrance"/>
        <Segmented label="Place to watch" value={mode} options={[{value:'here',label:'Here'},{value:'point',label:'Coordinates'}]} onChange={setMode}/>
        {mode==='point' && <>
          <Field label="Latitude" value={lat} onChange={setLat} placeholder="28.61"/>
          <Field label="Longitude" value={lon} onChange={setLon} placeholder="77.20"/>
          {needsTarget && <p>Use decimal degrees. Latitude must be within ±90 and longitude within ±180.</p>}
        </>}
        <Segmented label="Place alert duration" value={duration} options={timing([15,30,60])} onChange={setDuration}/>
        <p className="muted small">Uses precise location while Riri is open for up to {duration} minutes. The target stays in memory only. GPS can miss arrivals and use extra battery.</p>
        <Button disabled={!name.trim() || needsTarget} kind="primary" onClick={beginPlace}>Use my location for place alert</Button>
      </>}
    </Card>
    <Card>
      <h2>Low battery</h2>
      {battery ? <>
        <Pill kind="live">Until {localTime(battery.until)}</Pill>
        <p>{battery.detail}</p>
        <Button onClick={()=>end('battery')}>Clear battery cue</Button>
      </> : supportsBattery ? <>
        <p>Check once a minute for one hour, including during a walk. Get one cue at 20% or below when unplugged.</p>
        <Button onClick={startBattery}>Enable battery cue</Button>
      </> : <p>Battery cues require Riri 5.2 on Android.</p>}
    </Card>
    {history.length>0 && <Card>
      <h2>Recent activity</h2>
      <p className="muted small">Up to six events this session. No place names or coordinates are stored here.</p>
      <ul>{history.map((item,i)=><li key={i}>{localTime(item.at)} · {item.message}</li>)}</ul>
      <Button kind="ghost" onClick={clearHistory}>Clear activity</Button>
    </Card>}
  </Screen>;
}
