import { Capacitor, registerPlugin } from '@capacitor/core';
import { useEffect, useState } from 'react';
import { Button, Card, Note } from '../../ui/kit';
import { useVoiceActions } from '../../core/voice';
type Source='youtube'|'instagram'|'vlc';
interface State { available:boolean; active:boolean; reason:string; sources:Source[] }
const playback=registerPlugin<{status():Promise<State>;start(opts:{source:Source}):Promise<void>;stop():Promise<void>}>('RiriCaption');
const names={youtube:'YouTube',instagram:'Instagram',vlc:'VLC'};
export function SignedPlayback(){
  const [state,setState]=useState<State|null>(null);
  const [error,setError]=useState('');
  useEffect(()=>{
    if(!Capacitor.isPluginAvailable('RiriCaption'))return;
    let mounted=true;
    const get=()=>void playback.status().then(s=>{if(mounted)setState(s);}).catch(()=>{});
    get();const id=setInterval(get,2000);
    return ()=>{mounted=false;clearInterval(id);};
  },[]);
  async function start(source:Source){
    if(!state?.sources?.includes(source)||state.active)return;
    setError('');
    try{await playback.start({source});}catch{setError('Cannot start captions. Check Android sharing and audio permissions.');}
  }
  useVoiceActions('',[
    {say:['sign youtube','youtube captions'],run:()=>void start('youtube')},
    {say:['sign reels','instagram captions'],run:()=>void start('instagram')},
    {say:['sign vlc'],run:()=>void start('vlc')},
    {say:['end playback captions'],run:()=>void playback.stop()}
  ]);
  if(!state)return null;
  return <Card><h2 className="card-title">Signed captions in another app</h2>
    <p>Play permitted English media with a floating caption window. Known words get an Indian Sign Language clip. Full sentences may have gaps.</p>
    <Note>Use public videos only. Android can capture permitted media from the entire selected app, including private clips. Stay out of messages. Calls and protected streams are unsupported.</Note>
    <p role="status">{error||state.reason}</p>
    {state.active?<Button kind="danger" onClick={()=>void playback.stop()}>End playback captions</Button>:
    <div className="button-row">{(state.sources??[]).filter(s=>s in names).map(s=>
      <Button key={s} disabled={!state.available} onClick={()=>void start(s)}>{names[s]} captions</Button>)}</div>}
  </Card>;
}
