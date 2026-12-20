import {useEffect,useState} from 'react';
import {useRoute,navigate} from '../../core/nav';
import {announce,feedback,useCaption} from '../../core/feedback';
import {HAPTICS,stopVibration,vibrate,canVibrate,type HapticName} from '../../core/haptics';
import {updateProfile,useProfile} from '../../core/profile';
import {useVoiceActions} from '../../core/voice';
import {useCopy} from '../../core/i18n';
import {Button,Card,Note,Screen} from '../../ui/kit';
import {Icon} from '../../ui/Icon';
import {steps,type Tool} from './planner';
import {liveActions} from '../../core/assistant';

export const lanes=[
  {id:'vision',name:'Vision',hi:'दृष्टि',icon:'eye',tone:'visual',color:'honey',for:'Blind or low vision',hindi:'देखने में मदद',tools:['see','read','memory','library','notebook','guide']},
  {id:'hearing',name:'Hearing',hi:'श्रवण',icon:'ear',tone:'hearing',color:'azure',for:'Deaf or hard of hearing',hindi:'सुनने में मदद',tools:['talk','sound','class','media','notebook']},
  {id:'mobility',name:'Mobility',hi:'चलना',icon:'wheel',tone:'movement',color:'leaf',for:'Hands-free access & travel',hindi:'बिना हाथ लगाए नियंत्रण',tools:['control','routes','see','checkin','guide']},
  {id:'touch',name:'Touch',hi:'स्पर्श',icon:'hand',tone:'touch',color:'blush',for:'Deafblind & tactile access',hindi:'कंपन और ब्रेल',tools:['braille','guide','sound','talk']}
] as const;
const patterns:[HapticName,string,string][]=[
  ['distantLeft','Left','Long, pause, short'],['distantRight','Right','Short, pause, long'],
  ['near','Ahead','Three pulses'],['veryNear','Closer','Four quick pulses'],
  ['stop','Urgent stop','Three long pulses'],['siren','Siren','Long, medium, long'],
  ['horn','Horn','Short then very long'],['alarm','Alarm','Three even pulses'],
  ['name','Your name','Two short, one long']
];

function PatternLab(){
  const [message,setMessage]=useState('');
  const {event}=useCaption();
  useEffect(()=>()=>{if(!feedback.current)stopVibration();},[]);
  function test(id:HapticName,title:string){
    if(feedback.current)return;
    if(!canVibrate()){setMessage('This device does not expose vibration. Keep another alert channel enabled.');return;}
    vibrate(HAPTICS[id]);setMessage('Testing '+title+'. Check that you can feel the pattern.');
  }
  return <Card><h2>Learn the patterns</h2>
    <p>One phone motor uses timing to signal direction. A shorter gap means closer. Practice while seated.</p>
    <div className="v5-patterns">{patterns.map(([id,name,hint])=>
      <button disabled={!!event} key={id} onClick={()=>test(id,name)}>
        <span className="v5-beats" aria-hidden="true">{HAPTICS[id].map((n,i)=><i key={i} style={{flex:n,opacity:i%2?0:1}}/>)}</span>
        <strong>{name}</strong><small>{hint}</small>
      </button>)}</div>
    {message&&<p role="status">{message}</p>}
    <Button disabled={!!event} onClick={()=>{stopVibration();setMessage('Test ended.');}}>End pattern test</Button>
  </Card>;
}
export default function Access(){
  const {params}=useRoute(),p=useProfile(),t=useCopy();
  const lane=lanes.find(l=>l.id===params.get('mode'))??lanes[0];
  const tactile=lane.id==='touch';
  const [saved,setSaved]=useState('');
  const tools:readonly Tool[]=lane.tools;
  const available=tools.filter(id=>id!=='checkin'||liveActions());
  useVoiceActions(lane.name+' tools',available.map(id=>({say:['open '+steps[id][0],steps[id][0]],run:()=>navigate('/'+id)})));
  function apply(){
    if(tactile&&!canVibrate()){setSaved('Vibration unavailable. Kept your current preferences.');return;}
    const patch=lane.id==='vision'?{speech:true,vibration:true,captions:true,spatialTones:true,largeText:true}
      :lane.id==='hearing'?{speech:false,captions:true,vibration:true,largeText:true,spatialTones:false}
      :tactile?{speech:false,captions:false,vibration:true,spatialTones:false,brailleVibration:true}
      :{speech:true,vibration:true,captions:true};
    updateProfile({...patch,...(!tactile?{brailleVibration:false}:{})});
    const text='Alert preferences saved. Adjust them in Settings.';
    setSaved(text);announce(text,{haptic:'action'});
  }
  const selected=[p.speech&&'Speech',p.vibration&&'Vibration',p.captions&&'Captions'].filter(Boolean).join(' · ');
  return <Screen title={t(lane.name,lane.hi)} tone={lane.tone} icon={lane.icon} subtitle={t(lane.for,lane.hindi)}>
    <section className="stack">
      {available.map(id=><button key={id} className="pref-link" onClick={()=>navigate('/'+id)}>
        <span className={'orb '+lane.color}><Icon name={steps[id][2]}/></span>
        <span>{steps[id][0]}<small>{steps[id][1]}</small></span><Icon name="chevron"/></button>)}
      {lane.id==='vision'&&<button className="pref-link" onClick={()=>navigate('/kiosk')}><span className="orb honey"><Icon name="qr"/></span><span>Kiosk & pay<small>Read a screen or review a QR code.</small></span><Icon name="chevron"/></button>}
      {lane.id==='vision'&&<>
        <button className="pref-link" onClick={()=>navigate('/scene')}><span className="orb honey"><Icon name="camera"/></span><span>Describe<small>Left and right or clock positions</small></span><Icon name="chevron"/></button>
        <button className="pref-link" onClick={()=>navigate('/social')}><span className="orb honey"><Icon name="face"/></span><span>Faces<small>Expressions and people you know, with consent</small></span><Icon name="chevron"/></button>
        <button className="pref-link" onClick={()=>navigate('/checkout')}><span className="orb blush"><Icon name="card"/></span><span>Scan &amp; pay<small>Choose UPI review or practice</small></span><Icon name="chevron"/></button>
      </>}
    </section>
    {tactile&&<PatternLab/>}
    <Card><h2>Alert preferences</h2><p>Current · {selected||'No alert channel selected'}</p>
      {tactile&&<Note>Check the patterns first. This preset mutes automatic speech and ordinary alert captions. Urgent visual warnings stay available.</Note>}
      <Button disabled={tactile&&!canVibrate()} onClick={apply}>{tactile?'Use tactile alerts':lane.id==='hearing'?'Use large captions and vibration':lane.id==='vision'?'Use speech, large text and directional tones':'Use speech, captions and vibration'}</Button>
      {saved&&<p role="status">{saved}</p>}
      <Button onClick={()=>navigate('/settings')}>Adjust settings</Button>
    </Card>
  </Screen>;
}
