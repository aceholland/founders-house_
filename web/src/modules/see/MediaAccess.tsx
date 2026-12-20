import { Capacitor, registerPlugin } from '@capacitor/core';
import { useEffect, useRef, useState } from 'react';
import { useVoiceActions } from '../../core/voice';
import { useProfile } from '../../core/profile';
import { announce } from '../../core/feedback';
import { SignedPlayback } from './SignedPlayback';
import { Button, Card, Note, Screen } from '../../ui/kit';
import { navigate } from '../../core/nav';

export const narration=registerPlugin<{start(o:{instagram:boolean;speech:boolean}):Promise<void>;stop():Promise<void>;status():Promise<{active:boolean}>}>('RiriScreen');
export default function MediaAccess(){
  const [status,setStatus]=useState('');
  const [active,setActive]=useState(false);
  const busy=useRef(false);
  const p=useProfile();
  const supported=Capacitor.isPluginAvailable('RiriScreen');
  const tell=(s:string)=>{setStatus(s);announce(s);};
  useEffect(()=>{
    if(!supported)return;
    let live=true;
    const check=()=>narration.status().then(r=>{if(live)setActive(r.active);}).catch(()=>{});
    void check();const t=setInterval(check,2000);
    return ()=>{live=false;clearInterval(t);};
  },[supported]);
  async function start(instagram:boolean){
    if(busy.current||active||!supported)return;
    busy.current=true;setStatus('Choose the app to share in Android. You can cancel at any time.');
    try{await narration.start({instagram,speech:p.speech});setStatus('Use the Android recording indicator or the Riri notification to stop.');}
    catch{tell('Sharing cancelled or unavailable. Check notifications and the selected app.');}
    finally{busy.current=false;}
  }
  async function stop(){
    if(!supported)return;
    await narration.stop();setActive(false);tell('Screen descriptions stopped.');
  }
  useVoiceActions('Screen description',[
    {say:['start sharing','share my screen'],run:()=>void start(false)},
    {say:['open instagram'],run:()=>void start(true)},
    {say:['stop sharing'],run:()=>void stop()}
  ]);
  return <Screen title="Describe my screen" icon="video" subtitle="On-device object descriptions for videos and reels.">
    <Card><h2 className="card-title">{active?'Sharing is on':'Choose a video app'}</h2>
    <p>Android asks what to share each time. Choose one app when offered. Riri checks frames locally and names familiar objects. It can miss action, text and people.</p>
    <Note kind="warn">Keep private apps closed. Stop sharing before signing in or paying. No screen recording is saved.</Note>
    {!supported?<p>Screen description requires Riri 5.2 on Android.</p>:active?
      <Button kind="danger" big onClick={()=>void stop()}>Stop sharing</Button>:
      <div className="see-start"><Button kind="primary" onClick={()=>void start(false)}>Choose an app to share</Button>
      <Button onClick={()=>void start(true)}>Share and open Instagram</Button></div>}
    <p role="status">{status}</p>
    <p className="muted">Stop from the Riri notification or Android’s sharing indicator. Sharing ends after five minutes or when the phone locks. Protected content may be blank.</p>
    </Card>
    <SignedPlayback/>
    <Button icon="video" onClick={()=>navigate('/media')}>Watch a local lesson</Button>
  </Screen>;
}
