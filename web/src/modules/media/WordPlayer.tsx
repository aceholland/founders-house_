import { useEffect, useMemo, useRef, useState } from 'react';
import { feedback, onStopAll, useCaption } from '../../core/feedback';
import { canVibrate } from '../../core/haptics';
import { ownResource } from '../../core/resources';
import { speak, stopSpeaking } from '../../core/speech';
import { useVoiceActions } from '../../core/voice';
import { Button, Toggle } from '../../ui/kit';
import { translate, unicodeBraille } from '../braille/braille';
import { openBraille, useTactilePlayback } from '../braille/tactile';
import { SignAvatar } from '../sign/SignAvatar';
import { teachWord } from '../sign/teaching';
import type { SignEntry } from '../sign/vocabulary';
import { adjacentCaption, storyUnits } from '../sign/words';
import './reading.css';

interface Props {
  text:string;
  entries:Map<string,SignEntry>;
  story?:boolean;
  onClose?:()=>void;
}

/** Read a fixed snapshot so incoming captions never move the selected word. */
export function WordPlayer({ text, entries, story=false, onClose }:Props) {
  const units = useMemo(()=>storyUnits(text,entries.keys()),[text,entries]);
  const [index,setIndex] = useState(0);
  const [playing,setPlaying] = useState(false);
  const [replay,setReplay] = useState(0);
  const [narrate,setNarrate] = useState(false);
  const [slow,setSlow] = useState(false);
  const [film,setFilm] = useState(false);
  const [show,setShow] = useState(true);
  const {event} = useCaption();
  const tactile = useTactilePlayback();
  const unit = units[index];
  const active = unit && entries.get(unit.key);
  const previous = adjacentCaption(units,index,-1);
  const next = adjacentCaption(units,index,1);
  const caption = unit ? text.slice(unit.captionStart,unit.captionEnd) : '';
  const cells = useMemo(()=>translate(unit?.text ?? ''),[unit]);
  const duration = slow ? 1.65 : 1;
  const items = useMemo(()=>active?.clip ? [{label:active.label, clip:{...active.clip,
    durationMs:active.clip.durationMs*duration}}] : [],[active,duration]);
  const video = useRef<HTMLVideoElement>(null);
  const speaking = useRef(false);
  const pause = () => {
    setPlaying(false); tactile.stop();
    if (speaking.current && !feedback.current) stopSpeaking();
    speaking.current=false;
    video.current?.pause(); setShow(false);
  };
  const select = (i?:number) => {
    if (i === undefined || !units[i]) return;
    pause(); setIndex(i); setShow(true); setReplay(n=>n+1);
  };
  const play = () => {
    if (!unit || feedback.current) return;
    tactile.stop();
    if (index === units.length - 1) setIndex(0);
    setShow(true); setReplay(n=>n+1); setPlaying(true);
  };
  const read = (value:string) => {
    if (feedback.current || !value) return;
    pause(); speaking.current=true;
    void speak(value,{ force:true, interrupt:true, lang:/[\u0900-\u097f]/.test(value)?'hi-IN':'en-IN' })
      .then(()=>{speaking.current=false;});
  };
  const feel = () => { pause(); tactile.play(cells,slow?140:80); };
  useEffect(() => {
    const off=onStopAll(pause);
    return () => { off(); pause(); };
  },[]);
  useEffect(() => { if (event) pause(); },[event]);
  useEffect(() => { setIndex(0); setPlaying(false); },[text,entries]);
  useEffect(() => {
    if (!playing || !unit || feedback.current) return;
    const owner=ownResource('read along',{exclusive:true});
    if (!owner.active) return;
    const ms=Math.max(950, (active?.clip?.durationMs ?? 0)*1.25, unit.text.length*100)*duration;
    let timer=0;
    const hold = new Promise<void>(resolve => { timer=window.setTimeout(resolve,ms); });
    const speech = narrate ? speak(unit.text,{interrupt:true,force:true,lang:/[\u0900-\u097f]/.test(unit.text)?'hi-IN':'en-IN'}) : Promise.resolve();
    speaking.current=narrate;
    owner.cleanup(()=>{clearTimeout(timer); if(speaking.current && !feedback.current)stopSpeaking();speaking.current=false;});
    void Promise.all([hold,speech]).then(()=>{
      if (!owner.active || feedback.current) return;
      speaking.current=false;
      if (index+1<units.length) setIndex(index+1);
      else setPlaying(false);
    });
    return owner.release;
  },[playing,index,unit,active,duration,narrate,replay]);

  useVoiceActions(story?'Story reader':'Caption words',[
    {say:['play story','play words','play','continue story'],run:play},
    {say:['next word','next','अगला शब्द'],run:()=>select(index+1)},
    {say:['previous word','previous','पिछला शब्द'],run:()=>select(index-1)},
    {say:['next sentence','next caption'],run:()=>select(next)},
    {say:['previous sentence','previous caption'],run:()=>select(previous)},
    {say:['read sentence','read caption'],run:()=>read(caption)},
    {say:['read word'],run:()=>read(unit?.text)},
    {say:['replay word','show sign'],run:()=>select(index)},
    {say:['restart story','first word'],run:()=>select(0)},
    {say:['pause story','pause words'],run:pause},
    {say:['vibrate word'],run:feel},
    {say:['braille word'],run:()=>{ if(unit)openBraille(unit.text); }},
    {say:['narration on'],run:()=>setNarrate(true)},
    {say:['narration off'],run:()=>setNarrate(false)},
    {say:['slower'],run:()=>setSlow(true)},
    {say:['normal speed'],run:()=>setSlow(false)}
  ]);

  if (!unit) return <p role="status">Choose a shorter passage with readable words.</p>;
  const captionItems = units.map((word,i)=>({word,i})).filter(({word})=>word.captionStart===unit.captionStart);
  return <section className="word-player stack" aria-label={story?'Story reader':'Explore words'}>
    <div className="row-between">
      <span className="muted small">Word or phrase {index+1} of {units.length}</span>
      {onClose && <Button kind="ghost" onClick={onClose}>Close words</Button>}
    </div>
    <div className="story-line" aria-label="Select a word">
      {text.slice(unit.captionStart,captionItems[0].word.start)}
      {captionItems.map(({word,i})=><span key={word.start}>
        <button type="button" aria-current={i===index?'true':undefined} onClick={()=>select(i)}>{word.text}</button>
        {text.slice(word.end,Math.min(units[i+1]?.start ?? text.length,word.captionEnd))}
      </span>)}
    </div>
    <div className="story-word" aria-live={playing?'off':'polite'}><strong>{unit.text}</strong>
      <span className="braille-sample" aria-label="Braille cells">{cells.map(c=>c.kind==='unsupported'?'?':unicodeBraille(c.mask)).join('')}</span>
    </div>
    {show && active && ((film || !active.clip) && active.video
      ? <video ref={video} key={index+'-'+replay} className="sign-clip" src={active.video.url} muted autoPlay playsInline controls
          onLoadedMetadata={e=>{e.currentTarget.playbackRate=1/duration;}} aria-label={'ISL sign: '+active.label}/>
      : <SignAvatar key={index+'-'+replay} items={items} height={190} loop={false}/>)}
    <p className="muted small">{active ? (active.personal?'Your taught sign · ':'ISL example · ')+active.label : 'No saved sign for this word. Read it, feel its Braille cells or teach a sign.'}</p>
    <div className="button-row">
      <Button onClick={()=>select(index-1)} disabled={!index}>Previous word</Button>
      <Button kind="primary" onClick={playing?pause:play}>{playing?'Pause':story?'Play story':'Play words'}</Button>
      <Button onClick={()=>select(index+1)} disabled={index===units.length-1}>Next word</Button>
    </div>
    <div className="button-row">
      <Button onClick={()=>select(previous)} disabled={previous===undefined}>Previous sentence</Button>
      <Button onClick={()=>select(next)} disabled={next===undefined}>Next sentence</Button>
    </div>
    <div className="button-row">
      <Button onClick={()=>select(index)}>Replay word</Button>
      <Button onClick={()=>read(caption)}>Read sentence</Button>
      <Button onClick={()=>select(0)}>Start again</Button>
    </div>
    <div className="button-row">
      <Button onClick={()=>openBraille(unit.text)}>Braille word</Button>
      <Button onClick={tactile.playing?tactile.stop:feel} disabled={!canVibrate()}>{tactile.playing?'End vibration':'Vibrate word'}</Button>
      {!active && <Button onClick={()=>teachWord(unit.text)}>Teach this sign</Button>}
    </div>
    {tactile.status && <p role="status">{tactile.status}</p>}
    <Toggle label="Narrate each word" checked={narrate} onChange={setNarrate}/>
    <Toggle label="Slower playback" checked={slow} onChange={setSlow}/>
    <Toggle label="Use signer video when available" checked={film} onChange={setFilm}/>
  </section>;
}
