import { Capacitor, registerPlugin } from '@capacitor/core';
import { useEffect, useRef, useState } from 'react';
import { requestVoiceControl, useVoiceActions } from '../../core/voice';
import { useProfile } from '../../core/profile';
import { announce } from '../../core/feedback';
import { SignedPlayback } from './SignedPlayback';
import { Button, Card, Note, Screen, Toggle } from '../../ui/kit';
import { navigate } from '../../core/nav';
import './reels.css';

const players = {instagram:'Instagram',youtube:'YouTube',vlc:'VLC'};
type Player = keyof typeof players;
type PlayerState = {
  active:boolean; sources:Player[]; detail:string; caption:string; scene:string; voice:string
};
type Request = {
  source:Player|''; speech:boolean; hindi:boolean; cloud:boolean; offlineCaptions:boolean; endpoint?:string; code?:string
};
export const narration=registerPlugin<{
  start(o:Request):Promise<void>;stop():Promise<void>;status():Promise<PlayerState>
}>('RiriScreen');

export default function MediaAccess(){
  const p=useProfile();
  const hindi=p.language==='hi-IN';
  const t=(en:string,hi:string)=>hindi?hi:en;
  const [status,setStatus]=useState('');
  const [session,setSession]=useState<PlayerState>();
  const [cloud,setCloud]=useState(false);
  const [offlineCaptions,setOfflineCaptions]=useState(true);
  const [endpoint,setEndpoint]=useState('');
  const code=useRef<HTMLInputElement>(null);
  const [speaking,setSpeaking]=useState(p.speech);
  const [opening,setOpening]=useState(false);
  const busy=useRef(false);
  const request=useRef(0);
  const supported=Capacitor.isPluginAvailable('RiriScreen');
  const tell=(s:string)=>{setStatus(s);announce(s);};
  const active=!!session?.active;
  useEffect(()=>{
    if(!supported)return;
    let live=true;
    const check=async()=>{
      const id=request.current;
      try{
        const info=await narration.status();
        if(live&&id===request.current)setSession(info);
      }catch{if(live)setStatus('Cannot check Android sharing status.');}
    };
    void check();
    const timer=setInterval(check,850);
    return ()=>{live=false;clearInterval(timer);};
  },[supported]);
  function disableCloud(){
    if(code.current)code.current.value='';
    setCloud(false);setEndpoint('');
  }
  async function start(source:Player|''){
    if(busy.current||active||!supported)return;
    if(source&&!session?.sources?.includes(source)){
      tell(t('That player is unavailable. Choose another installed app.','यह ऐप उपलब्ध नहीं है। दूसरा ऐप चुनें।'));return;
    }
    const online=cloud&&!!source;
    const token=code.current?.value.trim()||'';
    if(online&&(!/^wss:\/\/[a-z\d.-]+(?::\d{1,5})?\/v1\/riri\/transcribe$/i.test(endpoint.trim())||!/^[a-zA-Z0-9_-]{32,128}$/.test(token))){
      tell('Check the WSS relay address and access code. Use the relay code, never your Deepgram API key.');return;
    }
    const options:Request={source,speech:speaking,hindi,cloud:online,offlineCaptions:!!source&&!online&&offlineCaptions};
    if(online){options.endpoint=endpoint.trim();options.code=token;}
    requestVoiceControl(false);
    disableCloud();
    const id=++request.current;
    busy.current=true;setOpening(true);
    setStatus(t('Approve only the video app in Android.','Android में सिर्फ़ वीडियो ऐप को चुनें।'));
    try{
      await narration.start(options);
      if(id!==request.current)return;
      const info=await narration.status();
      if(id!==request.current)return;
      setSession(info);
      setStatus('');
    }catch(error){
      if(id===request.current)tell(error instanceof Error?error.message:'Sharing cancelled or unavailable. Check permissions.');
    }finally{
      if(id===request.current){busy.current=false;setOpening(false);}
    }
  }
  async function stop(){
    if(!supported)return;
    ++request.current;
    try{
      await narration.stop();
      setSession(old=>old&&({...old,active:false,scene:'',caption:'',detail:'',voice:''}));
      tell(t('Screen descriptions stopped.','स्क्रीन का वर्णन बंद हो गया।'));
    }catch{tell('Use the Android screen sharing control to stop.');}
    finally{disableCloud();busy.current=false;setOpening(false);}
  }
  useVoiceActions('Screen description',[
    {say:['start sharing','share my screen'],run:()=>void start('')},
    {say:['open instagram','describe instagram','इंस्टाग्राम खोलो'],run:()=>void start('instagram')},
    {say:['open youtube','describe youtube','यूट्यूब खोलो'],run:()=>void start('youtube')},
    {say:['open vlc','describe vlc'],run:()=>void start('vlc')},
    {say:['stop sharing','शेयर बंद करो'],run:()=>void stop()}
  ]);
  return <Screen title={t('Describe my screen','मेरी स्क्रीन बताएँ')} icon="video"
    subtitle={t('Hear short scene descriptions in the pauses between lines.','डायलॉग के बीच सुनें कि वीडियो में क्या हो रहा है।')}>
    <Card className="reel-intro">
      <h2 className="card-title">{active?t('Sharing is on','शेयरिंग चालू है'):t('Reels and videos','रील और वीडियो')}</h2>
      {active||opening?<div className="reel-stack">
        <Button kind="danger" big onClick={()=>void stop()}>{t('Stop sharing','शेयर बंद करें')}</Button>
        <p>{t('In the Riri notification, choose Describe now to hear a scene immediately, even over dialogue.','तुरंत सुनने के लिए नोटिफिकेशन में Describe now चुनें।')}</p>
        {session?.scene&&<p className="reel-scene">{session.scene}</p>}
        {session?.caption&&<div className="reel-caption"><strong>{t('Live captions','लाइव कैप्शन')}</strong><p dir="auto">{session.caption}</p></div>}
        {session?.voice&&<p>{session.voice}</p>}
      </div>:<>
        <p>{t('Choose your player, then share that same app in Android. Riri watches movement and waits for a pause before speaking.','अपना वीडियो ऐप चुनें और Android में उसी ऐप को शेयर करें। डायलॉग रुकने पर रिरी सीन बताएगी।')}</p>
        {supported&&<Toggle label={t('Speak descriptions','सीन बोलकर बताएँ')} checked={speaking} onChange={setSpeaking}
          hint={t('Uses an offline English voice. Change language in Settings.','ऑफ़लाइन हिंदी आवाज़ की ज़रूरत होगी।')}/>}
      </>}
      <p role="status">{status||session?.detail}</p>
    </Card>
    {supported&&!opening&&!active&&<>
      <Card className="reel-stack">
        <h2 className="card-title">{t('Listen for dialogue','डायलॉग पहचानें')}</h2>
        <p>{t('Only the selected player’s permitted media audio is used. Android asks for audio permission. This feature never records the room.','सिर्फ़ चुने हुए ऐप का मीडिया ऑडियो सुना जाएगा। Android ऑडियो की अनुमति माँगेगा। कमरे की आवाज़ रिकॉर्ड नहीं होगी।')}</p>
        {session?.sources?.length?<><Toggle label={t('Deepgram live captions','Deepgram लाइव कैप्शन')} checked={cloud}
          hint={t('Optional. Off keeps all processing on this phone.','वैकल्पिक। बंद होने पर सब कुछ फ़ोन पर चलता है।')}
          onChange={value=>{if(value)setCloud(true);else disableCloud();}}/>
          {!cloud&&<Toggle label={t('Offline captions','ऑफ़लाइन कैप्शन')} checked={offlineCaptions} onChange={setOfflineCaptions}
            hint={t('English captions appear in the notification. Turn off to reduce battery use.','नोटिफिकेशन में हिंदी कैप्शन दिखेंगे। बैटरी बचाने के लिए बंद करें।')}/>}
          {cloud&&<div className="reel-stack reel-cloud">
            <Note kind="warn">{t('Once you start, permitted audio from the entire chosen player goes to your relay and Deepgram. Use public videos only. Screen images stay on this phone.','चुने हुए ऐप का ऑडियो आपके सर्वर और Deepgram को भेजा जाएगा। निजी वीडियो न खोलें। स्क्रीन के चित्र फ़ोन पर ही रहेंगे।')}</Note>
            <label>Secure relay address<input type="url" autoCapitalize="none" autoComplete="off" spellCheck={false}
              value={endpoint} placeholder="wss://host/v1/riri/transcribe" onChange={e=>setEndpoint(e.target.value)}/></label>
            <label>Relay access code<input ref={code} autoComplete="off" spellCheck={false} maxLength={128} type="password"/></label>
            <p>Use your server’s session code. Keep the Deepgram API key on the server. These fields clear when sharing starts.</p>
          </div>}
          {(Object.keys(players) as Player[]).filter(id=>session.sources.includes(id)).map(id=>
            <Button kind="primary" key={id} onClick={()=>void start(id)}>{t('Describe ','वर्णन करें · ')}{players[id]}{cloud?' · Deepgram':''}</Button>)}
        </>:<Note>{session?t('For dialogue timing, install Instagram, YouTube or VLC on Android 10 or newer.','Android 10 या नए फ़ोन पर Instagram, YouTube या VLC ज़रूरी है।'):'Checking available players…'}</Note>}
        <p className="muted">{t('If audio is blocked, automatic speech waits. Loud music may delay descriptions.','अगर ऑडियो ब्लॉक है तो रिरी अपने आप नहीं बोलेगी। तेज़ संगीत से देरी हो सकती है।')}</p>
      </Card>
      <Card className="reel-stack">
        <h2 className="card-title">{t('Visual only','केवल स्क्रीन')}</h2>
        <p>{t('Share another app or a silent clip. This mode can speak over dialogue. It uses no audio input or cloud captions.','दूसरा ऐप या बिना आवाज़ वाला वीडियो चुनें। इस मोड में रिरी डायलॉग के ऊपर बोल सकती है।')}</p>
        <Button onClick={()=>void start('')}>{t('Choose an app to share','ऐप चुनें')}</Button>
      </Card>
    </>}
    {!supported&&<Note>Live screen description requires Riri 5.3 on Android.</Note>}
    <Note kind="warn">{t('Stop from the notification before viewing private content. Sharing ends on lock or after five minutes. Protected video may be blank.','निजी जानकारी खोलने से पहले नोटिफिकेशन से शेयरिंग बंद करें। लॉक होने पर या पाँच मिनट बाद यह बंद हो जाती है।')}</Note>
    {!active&&!opening&&<><SignedPlayback/><Button icon="video" onClick={()=>navigate('/media')}>Watch a local lesson</Button></>}
  </Screen>;
}
