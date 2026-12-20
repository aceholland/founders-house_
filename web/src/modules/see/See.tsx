import { useEffect, useRef, useState } from 'react';
import { isRehearsal } from '../../core/rehearsal';
import { grabFrame, useCamera, useFrameLoop } from '../../core/camera';
import { observe } from '../../core/context5';
import { feedback, onStopAll, Priority, useCaption } from '../../core/feedback';
import { useCameraHeading } from '../../core/heading';
import { objectDetector, videoTs } from '../../core/models';
import { useCameraRequest, type CameraAction } from '../../core/cameraRequest';
import { useFrameWatch } from '../guide/useFrameWatch';
import { navigate } from '../../core/nav';
import { recognize } from '../../core/ocr';
import { useYaw } from '../../core/orientation';
import { aidFor, getProfile, updateProfile, useProfile } from '../../core/profile';
import { requestMotionPermission, useGeolocation, useTilt } from '../../core/sensors';
import { isSpeaking, speak, stopSpeaking, useWakeState } from '../../core/speech';
import { requestVoiceControl, useVoiceActions, useVoiceState } from '../../core/voice';
import { Button, Card, Field, More, Note, Screen, Toggle } from '../../ui/kit';
import { defaultFocal, describeObservation, Observation, pitchFromBeta } from '../guide/estimate';
import { WalkVision } from '../guide/walkVision';
import { sceneContext } from '../guide/attention';
import { limitedVisibility, poorLight } from '../guide/warnings';
import { findTarget, groupLines, positionWords } from '../kiosk/kiosk';
import { decodeQr } from '../kiosk/upi';
import { isSensitiveMemory, recall, similarMemory, rememberObservation, rememberSpoken, setObservationMemory, useObservationMemory } from '../scene/memory';
import { studyAnswer, studyOutline } from '../read/study';
import { clearPeople } from '../social/faces';
import { KnownPeople } from '../social/KnownPeople';
import { useLiveFaces } from '../social/useLiveFaces';
import { useRoadAlerts } from '../sound/useRoadAlerts';
import { bankQrIssue, parseBankCode, type BankDraft } from './checkout';
import { canUseBank, CheckoutReview } from './CheckoutReview';
import { safePrint, SceneNarration, SceneQuestions, SteadyView } from './focus';
import { VoiceCheck } from './VoiceCheck';
import { PersonalItems } from './PersonalItems';

const guidance = 'Point the camera ahead. Hold steady over print, or say describe, read, or remember my keys are on the table.';
function summary(objects: Observation[], basis:string,clock=false) {
  if(!objects.length)return 'No recognized objects. The path is unverified.';
  return (basis==='travel'?'Along your direction of travel. ':'Relative to the camera. ')+[...objects].sort((a,b)=>Number(b.closing??false)-Number(a.closing??false)||(a.metres??99)-(b.metres??99)).slice(0,3).map(o=>
    (o.score<.5?'Something '+o.direction:describeObservation(o,clock))+(o.closing?', possibly approaching':'')).join('. ')+'.';
}

export default function See(){
  const p=useProfile(), voice=useVoiceState();
  const wake=useWakeState();
  const rehearsal=isRehearsal();
  const [teaching,setTeaching]=useState(false);
  const [clock,setClock]=useState(false);
  const cam=useCamera();
  const [starting,setStarting]=useState(false);
  const [road,setRoad]=useState(false), [useGps,setGps]=useState(false), [faceOn,setFace]=useState(false);
  const {readSteadyPrint:autoRead,describeChanges:narrate}=p;
  const setRead=(readSteadyPrint:boolean)=>updateProfile({readSteadyPrint});
  const setNarrate=(describeChanges:boolean)=>updateProfile({describeChanges});
  const [reply,setReply]=useState(''), [scene,setScene]=useState(''), [basis,setBasis]=useState('camera');
  const [note,setNote]=useState(''), [target,setTarget]=useState(''), [place,setPlace]=useState('');
  const [draft,setDraft]=useState<BankDraft|null>(null);
  const [practice,setPractice]=useState(false);
  const [held,setHeld]=useState(false), [reading,setReading]=useState(false);
  const [turning,setTurning]=useState(false);
  const [scanning,setScan]=useState(false);
  const [depth,setDepth]=useState('');
  const readJob=useRef<AbortController|null>(null);
  const passage=useRef(''),questionId=useRef(0);
  const questions=useRef(new SceneQuestions());
  const memory=useObservationMemory();
  const [qrOnly,setQrOnly]=useState(false);
  const pending=useRef<{action:'read'|'handwriting'|'describe'|'find';label?:string;until:number}|null>(null);
  const interrupted=useRef(false), epoch=useRef(0);
  const running=cam.running, walking=running&&!qrOnly;
  const roadStatus=useRoadAlerts(walking&&road&&!voice.on&&!draft);
  const faces=useLiveFaces(cam.videoRef,walking&&faceOn&&!draft&&!rehearsal);
  const yaw=useYaw(walking&&!rehearsal),compass=useCameraHeading(walking&&!rehearsal), tilt=useTilt(walking&&!rehearsal);
  const geo=useGeolocation(useGps&&walking&&!rehearsal);
  const generation=useRef(0), ownVoice=useRef(false);
  const guide=useRef(new WalkVision()), focus=useRef(new SteadyView());
  const lastCheck=useRef(-Infinity), narration=useRef(new SceneNarration()), lastSaid=useRef(0);
  const lastLow=useRef(false), autoJob=useRef(false), changing=useRef(false);
  const lastFace=useRef(''), nextQr=useRef(0), locked=useRef(false), busy=useRef(false);
  const explainedCode=useRef(-1);
  const thumb=useRef<HTMLCanvasElement|null>(null);
  const latest=useRef({autoRead,narrate,faceOn,place});
  latest.current={autoRead,narrate,faceOn,place};
  const {event}=useCaption();
  const danger=event?.priority===Priority.DANGER;
  const quiet=()=>!feedback.current && !isSpeaking();
  // Private replies do not enter Home's alert history. Never queue a stale answer behind danger.
  const say=(s:string,explicit=true)=>{
    if(!s || feedback.current?.priority===Priority.DANGER || (!explicit&&!quiet()))return;
    setReply(s);lastSaid.current=performance.now();
    if(getProfile().speech)void speak(s,{interrupt:explicit});
  };
  function release(){
    pending.current=null;interrupted.current=false;setQrOnly(false);epoch.current++;
    generation.current++;locked.current=false;busy.current=false;
    readJob.current?.abort();readJob.current=null;setDepth('');
    passage.current='';questionId.current++;
    if(ownVoice.current){requestVoiceControl(false);ownVoice.current=false;}
    cam.stop();clearPeople();setObservationMemory(false);stopSpeaking();
    feedback.clear('see-walk');
    observe('vision','');
    guide.current.reset();focus.current=new SteadyView();
    questions.current=new SceneQuestions();
    narration.current=new SceneNarration();lastFace.current='';lastCheck.current=-Infinity;nextQr.current=0;explainedCode.current=-1;
    lastLow.current=false; changing.current=false;autoJob.current=false;setTurning(false);
    setStarting(false);setDraft(null);setScan(false);setPractice(false);setReading(false);setFace(false);
    setHeld(false);setScene('');setReply('');setNote('');setTarget('');setPlace('');setRoad(false);setGps(false);
  }
  async function start(listening:boolean,scanner=false){
    if(starting||running)return;
    const session=++generation.current;
    setStarting(true);
    setQrOnly(scanner);
    if(!scanner&&!rehearsal)void requestMotionPermission();
    const started=await cam.start();
    if(session!==generation.current)return;
    setStarting(false);
    if(!started){pending.current=null;say('Camera unavailable. Check camera permission, or use a memory command.');return;}
    // Android presents one runtime permission dialog at a time.
    if(listening && !voice.on){ownVoice.current=true;requestVoiceControl(true);}
    if(pending.current)pending.current.until=performance.now()+10000;
    say(rehearsal?'Practice image. Your camera is off. Stay seated.':scanner?'QR only. Stop walking and hold the code in view.':pending.current?'Hold the camera steady.':guidance);
  }
  function requestView(action:CameraAction){
    if(locked.current || danger || document.hidden || starting)return;
    if(action==='scan'&&isRehearsal()){
      say('Practice camera only. Use Practice checkout to try a sample payment.');
      setPractice(true);return;
    }
    if(action==='scan'&&!running){
      if(!canUseBank()){navigate('/checkout');return;}
      setPractice(false);setReply('');nextQr.current=0;
      void start(false,true);
      return;
    }
    if(qrOnly)return;
    if(action==='start'){void start(false);return;}
    if(action==='scan'){
      if(scanning)return;
      epoch.current++;readJob.current?.abort();pending.current=null;
      nextQr.current=0;setPractice(false);setScan(true);
      say('Hold the payment QR in view.');
      return;
    }
    if(scanning)cancelScan();
    // Replace stale work with the latest explicit request. An explicit read
    // on a live stream still uses the current frame without an extra dwell.
    if(busy.current&&autoJob.current){epoch.current++;readJob.current?.abort();}
    if(running&&!busy.current&&action!=='describe'){
      pending.current=null;
      void inspect(action==='read'?'print':'handwriting');
      return;
    }
    pending.current={action,until:performance.now()+10000};
    if(!running)void start(false);
  }
  function locateLabel(label:string){
    if(locked.current||danger||document.hidden||starting)return;
    const name=label.trim().replace(/^the /i,'').replace(/ button$/i,'');
    if(!name||name.length>80||isSensitiveMemory(name)){say('Say find button followed by a short public label.');return;}
    if(scanning)cancelScan();
    setTarget(name);
    if(busy.current&&autoJob.current){epoch.current++;readJob.current?.abort();}
    if(running&&!busy.current&&!changing.current){
      pending.current=null;
      void inspect('find',name);return;
    }
    pending.current={action:'find',label:name,until:performance.now()+10000};
    if(!running)void start(false);else say('Hold steady. I will look for the label.');
  }
  useEffect(()=>{
    const off=onStopAll(release);
    return ()=>{off();release();};
  },[]);
  useCameraRequest('/see',requestView);
  function cancelScan(){
    if(!scanning||locked.current)return;
    epoch.current++;setScan(false);say('Scan cancelled.');
  }
  // A request from the live session reuses the camera, leaving obstacle
  // detection in its own loop. Never keep hunting for a QR indefinitely.
  useEffect(()=>{
    if(!scanning||!walking)return;
    const timer=setTimeout(()=>{
      if(locked.current)return;
      epoch.current++;setScan(false);say('No payment code found. Hold steady and say scan again.');
    },3200);
    return ()=>clearTimeout(timer);
  },[scanning,walking]);
  useFrameLoop(scanning&&walking,cam.videoRef,3,async()=>{
    if(!busy.current&&!locked.current&&!danger)await inspect('qr');
  });
  useEffect(()=>{
    if(!qrOnly||!running)return;
    const timer=setTimeout(()=>{
      if(locked.current)return;
      cam.stop();say('No payment code found. Bring the code closer, then scan again.');
    },20000);
    return ()=>clearTimeout(timer);
  },[qrOnly,running]);
  useEffect(()=>{
    if(!running)return;
    const stream=cam.videoRef.current?.srcObject as MediaStream|null;
    const ended=()=>{release();say('Camera disconnected. Visual warnings stopped.');};
    stream?.getTracks().forEach(t=>t.addEventListener('ended',ended));
    return ()=>stream?.getTracks().forEach(t=>t.removeEventListener('ended',ended));
  },[running]);
  useEffect(()=>{
    if(!faceOn)clearPeople();
    if(!running||!faceOn||!faces.count||draft||turning)return;
    const timer=setTimeout(()=>{
      if(faces.status!==lastFace.current && !changing.current && quiet() && performance.now()-lastSaid.current>8000){
        lastFace.current=faces.status;say(faces.status,false);
      }
    },850);
    return ()=>clearTimeout(timer);
  },[faces.status,faceOn,running,draft,turning]);
  const dismiss=(s:string)=>{
    locked.current=false;nextQr.current=performance.now()+12000;
    setDraft(null);setPractice(false);setScan(false);say(s);
  };
  useEffect(()=>{
    if(danger){
      interrupted.current=!!draft||scanning||(qrOnly&&running);
      epoch.current++;pending.current=null;readJob.current?.abort();
      questionId.current++;passage.current='';locked.current=false;nextQr.current=performance.now()+5000;
      setDraft(null);setPractice(false);setScan(false);setReply('');
      if(qrOnly)cam.stop();
    }else if(interrupted.current){
      interrupted.current=false;
      say('Payment review cancelled by an alert. Stop moving, then scan again.');
    }
  },[danger]);
  async function inspect(request:'auto'|'print'|'handwriting'|'qr'|'find'|'scanner',label=''){
    const video=cam.videoRef.current;
    if(!running||!video?.videoWidth){if(request!=='auto')say('Start the camera first.');return;}
    if(locked.current||danger)return;
    if(busy.current){if(request!=='auto')say('Still reading. Try again in a moment.');return;}
    const id=generation.current,version=epoch.current,rev=focus.current.revision;
    const valid=()=>generation.current===id && version===epoch.current && !document.hidden && !!video.srcObject && !locked.current &&
      feedback.current?.priority!==Priority.DANGER && (request!=='auto'||focus.current.revision===rev);
    busy.current=true;autoJob.current=request==='auto';
    const now=performance.now();
    focus.current.mark(now);
    try{
      if(request==='auto'&&explainedCode.current===rev)return;
      if(!isRehearsal()&&(request==='qr'||request==='scanner'||request==='auto')){
        const code=await decodeQr(video);
        if(!valid())return;
        if(request==='scanner'){
          if(!code)return;
          cam.stop();
        }
        if(code){
          if(request==='qr')setScan(false);
          if(request==='auto' && now<nextQr.current)return;
          // Never replay an unchanging checkout prompt on the OCR timer.
          // Remember only the view revision, never a copy of the QR data.
          explainedCode.current=rev;
          nextQr.current=now+8000;
          if(/^RIRI:DEMO:SHARMA(?::200)?$/.test(code)){
            setPractice(true);say('Sharma Store practice code. Say practice checkout. No money will be sent.');return;
          }
          if(request==='auto'){
            if(/^upi:/i.test(code))say('Payment QR detected. Stop moving and say scan and pay to review.',false);
            return;
          }
          const parsed=parseBankCode(code);
          if(!parsed){say(bankQrIssue(code));return;}
          if(!canUseBank()){say('UPI review requires the Riri 5.3 Android app.');return;}
          locked.current=true;questionId.current++;passage.current='';observe('vision','');setDraft(parsed);setScan(false);setPractice(false);
          say('Unverified QR for '+parsed.pn+', '+parsed.pa+'. '+(parsed.amount?'₹'+parsed.amount+'. Say review payment or cancel payment.':'Say amount followed by rupees.'));
          return;
        }
        if(request==='qr')return;
      }
      if(request==='auto'&&!latest.current.autoRead)return;
      setReading(true);
      const frame=grabFrame(video);
      const job=readJob.current=new AbortController();
      const r=await recognize(frame,p.language==='hi-IN'?'eng+hin':'eng',
        {engine:request==='handwriting'?'handwriting':'print',signal:job.signal});
      if(!valid() || (request==='auto'&&!latest.current.autoRead))return;
      const print=safePrint(r,request!=='auto');
      if(print.kind==='private'){
        release();say('Camera stopped. This may be a private screen.');return;
      }
      if(request==='find'){
        const match=findTarget(label,groupLines(r.words).filter(l=>l.confidence>=55));
        say(match&&!match.ambiguous?match.line.text+' is '+positionWords(match.line,r.width,r.height)+'. Check before tapping.':'I cannot locate one clear match. Move closer and try again.');return;
      }
      if(request==='auto'){
        if(print.kind==='read' && quiet() && focus.current.fresh(print.text,performance.now())){
          passage.current=print.text;say(print.text,false);
        }
      } else {
        passage.current=print.kind==='read'?print.text:'';
        say((request==='handwriting'&&print.kind==='read'?'Possible reading. ':'')+print.text);
      }
    }catch{if(valid()&&request!=='auto'&&request!=='scanner'&&request!=='qr')say('Could not read this frame. Hold steady and try again.');}
    finally{if(id===generation.current){busy.current=false;autoJob.current=false;readJob.current=null;setReading(false);}}
  }
  const freshFrame=useFrameWatch(walking,cam.videoRef,()=>{
    release();say('Camera stalled. Visual warnings stopped. Start the camera again.');
  });
  useFrameLoop(running,cam.videoRef,qrOnly?3:9,async(v,now)=>{
    if(qrOnly){
      if(!busy.current&&!danger&&!locked.current)await inspect('scanner');
      return;
    }
    const session=generation.current;
    try{
      const detector=await objectDetector();
      if(session!==generation.current||!v.srcObject||!freshFrame(v,now))return;
      const det=detector.detectForVideo(v,videoTs());
      const w=v.videoWidth,h=v.videoHeight;
      const aid=aidFor(p);
      let view:ReturnType<SteadyView['update']>|undefined;
      if (now-lastCheck.current>=280) {
        lastCheck.current=now;
        const canvas=thumb.current??=document.createElement('canvas');
        if(canvas.width!==56 || canvas.height!==40){canvas.width=56;canvas.height=40;}
        const ctx=canvas.getContext('2d',{willReadFrequently:true})!;
        ctx.drawImage(v,0,0,56,40);
        const pixels=ctx.getImageData(0,0,56,40).data;
        const revision=focus.current.revision;
        view=focus.current.update(pixels,now);
        if (revision!==view.revision && autoJob.current)readJob.current?.abort();
        // Black-and-white print and QR displays can still have clear edges.
        lastLow.current=poorLight(pixels) && !view.textured;
      }
      const low=lastLow.current;
      const result=guide.current.update({
        video:v,limited:low,
        boxes:det.detections.map(d=>({label:d.categories[0]?.categoryName??'object',score:d.categories[0]?.score??0,
          x:d.boundingBox!.originX,y:d.boundingBox!.originY,w:d.boundingBox!.width,h:d.boundingBox!.height})),
        camera:{width:w,height:h,focal:defaultFocal(w,h,p.focalScale),cameraHeight:p.cameraHeightCm/100,pitchDownRad:pitchFromBeta(tilt.current)},
        clearance:Math.max(p.widthCm,aid.minWidthCm)/100+0.3,wheels:!aid.stepsAllowed,sensitivity:p.sensitivity,
        yaw:yaw.current,compass:compass(),fix:useGps&&!geo.error?geo.fix:null,now
      });
      feedback.replace('see-walk',result.cues);
      const urgent=feedback.current?.priority===Priority.DANGER;
      changing.current=result.moving;
      if (result.moving || low || urgent) {
        focus.current.interrupt();
        if (autoJob.current || urgent)readJob.current?.abort();
      }
      const visible=locked.current||urgent ? [] : result.stable;
      questions.current.update(visible,result.basis,now);
      observe('vision',locked.current?'':sceneContext(result.stable),{urgent:result.cues[0]?.priority===Priority.DANGER});
      if(!view)return;
      setDepth(result.depth?.available ? result.depth.hint || result.depth.status : '');
      setTurning(result.moving);setBasis(result.basis);setHeld(view.steady && !result.moving && !low && !urgent);
      const desc=summary(result.observations,result.basis,clock);
      setScene(low?limitedVisibility.message:desc);
      const job=pending.current;
      if(job&&now>job.until){pending.current=null;say('Hold steady and ask again.');return;}
      if(low||result.moving||locked.current||urgent||scanning)return;
      if(job){
        if(job.action==='describe'){pending.current=null;say(desc);return;}
        if(!busy.current&&view.steady){
          pending.current=null;
          void inspect(job.action==='find'?'find':job.action==='read'?'print':'handwriting',job.label);
        }
        return;
      }
      if(teaching)return;
      if(view.steady && memory){
        const items=result.stable.filter(o=>o.score>=0.65).map(o=>o.label);
        if(items.length)rememberObservation(items,latest.current.place);
      }
      if(autoRead && !busy.current && view.ready && view.textured && !feedback.current && !isSpeaking())void inspect('auto');
      if(narrate&&!busy.current&&quiet()&&now-lastSaid.current>8500){
        const changes=narration.current.next(result.stable,now);
        if(changes.length)say(summary(changes,result.basis,clock),false);
      }
    }catch{if(session===generation.current){release();say('Visual detection stopped. The model could not run.');}}
  });
  function remember(text:string){
    const r=rememberSpoken(text);say(r.message);
    if(r.ok)setNote('');
  }
  function ask(text:string,allowScene=true){
    if(locked.current||danger)return;
    const id=++questionId.current;
    const question=text.trim().replace(/^ask (?:the |this )?page\s*/i,'');
    if(question!==text.trim()){say(studyAnswer(passage.current,question));return;}
    const find=text.trim().match(/^(?:find|locate|show me) (?:the )?(?:button|label) (.+)$/i);
    if(find&&allowScene){locateLabel(find[1]);return;}
    const visible=allowScene&&running?questions.current.answer(text,performance.now(),clock):null;
    if(visible){say(visible);return;}
    const exact=recall(text);
    if(exact.ids.length||!text.trim()){say(exact.message);return;}
    const previous=lastSaid.current;
    void similarMemory(text).then(match=>{
      if(id===questionId.current&&previous===lastSaid.current&&!document.hidden&&!locked.current)say((match??exact).message);
    });
  }
  function voiceMode(){
    setRoad(false);
    if(!voice.on){ownVoice.current=true;requestVoiceControl(true);}
    else requestVoiceControl(false);
  }
  function scan(){requestView('scan');}
  function changePlace(value:string){
    if(!memory){say('Turn on remember steady scenes first.');return;}
    if(!value.trim()||value.length>80||isSensitiveMemory(value)){say('Choose a short place name without private details.');return;}
    setPlace(value.trim());
    say('Place updated. '+value.trim()+'.');
  }
  function allowScenes(){
    setObservationMemory(true);
    say(rehearsal?'Practice sightings stay in memory until you leave practice.':'Automatic saving on for this session. Saved labels stay on this phone until you remove them.');
  }
  function matchMotion(text:string){
    if(!running){say('Start the camera first.');return;}
    const answer=questions.current.answer('is the '+text,performance.now(),clock);
    say(answer??'Try asking “Is the person getting closer?”');
  }
  useVoiceActions('See with Riri',qrOnly?[
    {say:['scan and pay','scan again','scan qr','scan upi qr'],run:scan},
    {say:['cancel scan','stop camera','end session'],run:()=>{release();navigate('/checkout');}},
    {say:['practice checkout'],run:()=>navigate('/pay')},
  ]:[
    {say:['start','start camera','शुरू करो'],run:()=>void start(true)},
    {say:['describe','describe now','describe the room','what is around me','what is ahead','what do you see','बताओ'],run:()=>requestView('describe')},
    {say:['clock directions','clock positions','use clock positions'],run:()=>{setClock(true);say('Clock directions on. Say describe for the current view.');}},
    {say:['left and right','left right','use sides','side directions'],run:()=>{setClock(false);say('Using left and right. Say describe for the current view.');}},
    {say:['what is approaching',"what's approaching",'what is approaching me','what is moving towards me','what is getting closer',"what's getting closer",'what is coming','क्या पास आ रहा है'],run:()=>running?ask('what is approaching'):say('Start the camera first.')},
    {say:['what is moving away',"what's moving away",'what is getting farther','क्या दूर जा रहा है'],run:()=>running?ask('what is moving away'):say('Start the camera first.')},
    {say:['is the','is a','is an','is this','is that','are the'],acceptsRest:true,run:matchMotion},
    {say:['read','read this','read aloud','read page','पढ़ो'],run:()=>requestView('read')},
    {say:['read handwriting','read my notes','लिखावट पढ़ो'],run:()=>requestView('handwriting')},
    {say:['summarize page','outline page'],run:()=>say(studyOutline(passage.current).join(' ')||'Read a page first.')},
    {say:['ask page','ask this page'],acceptsRest:true,run:q=>say(studyAnswer(passage.current,q))},
    {say:['set place','set place to','name this spot','name this place','my current place is','i am at'],acceptsRest:true,run:changePlace},
    {say:['remember','save a note','याद रखो'],acceptsRest:true,run:r=>remember(r)},
    {say:['where did i leave','where did i put','where did i keep','where did i last see','find my'],acceptsRest:true,run:text=>ask(text,false)},
    {say:['where did you see','where did you last see','last sighting of'],acceptsRest:true,run:text=>ask('where did you see '+text,false)},
    {say:['where is',"where's",'where are','कहाँ है'],acceptsRest:true,run:ask},
    {say:['find button','locate button','find the button','find','locate','where is the button'],acceptsRest:true,run:locateLabel},
    {say:['scan and pay','scan again','scan qr','pay'],run:scan},
    {say:['cancel scan'],run:cancelScan},
    {say:['practice checkout'],run:()=>navigate('/pay')},
    {say:['remember scenes','remember steady scenes','enable scene memory','turn on scene memory','scene memory on'],run:allowScenes},
    {say:['stop saving scenes','turn off scene memory','disable scene memory','scene memory off'],run:()=>{setObservationMemory(false);setPlace('');say('Automatic saving off.');}},
    {say:['faces','face cues'],run:()=>say('Ask permission, then say enable face cues.')},
    {say:['enable face cues'],run:()=>{if(rehearsal)say('Face cues require a live camera and permission.');else if(running)setFace(true);}},
    {say:['disable face cues'],run:()=>setFace(false)},
    {say:['who is this'],run:()=>void faces.match().then(s=>s&&say(s))},
    {say:['quiet descriptions','only describe on request'],run:()=>{setNarrate(false);say('Automatic descriptions off. Obstacle alerts stay on.');}},
    {say:['quiet walking','alerts only'],run:()=>{setNarrate(false);setRead(false);say('Alerts only. You can still ask me to read or describe.');}},
    {say:['read steady print','automatic reading on'],run:()=>setRead(true)},
    {say:['automatic reading off'],run:()=>setRead(false)},
    {say:['describe changes','resume descriptions'],run:()=>setNarrate(true)},
    {say:['repeat answer'],run:()=>say(reply)},
    {say:['stop camera','end session'],run:release},
  ]);
  const review=draft&&!danger&&<CheckoutReview key={draft.nonce} draft={draft} close={dismiss} say={say}
    beforeOpen={()=>{setRoad(false);requestVoiceControl(false);stopSpeaking();}}/>;
  if(qrOnly)return <Screen title="Scan UPI QR" icon="qr" tone="visual" subtitle="Stay still. QR only, no walking alerts.">
    <div className={'see-lens '+(running?'on':'')} hidden={!running&&!starting}>
      <video ref={cam.videoRef} muted playsInline aria-hidden/>
      <div className="see-meter">{starting?'Starting camera…':'Looking for a UPI QR…'}</div>
    </div>
    {cam.error&&<Note kind="warn">{cam.error}</Note>}
    {review}
    {!!reply&&!danger&&!draft&&<p role="status" className="see-reply">{reply}</p>}
    {practice&&<Button kind="primary" onClick={()=>navigate('/pay')}>Practice checkout</Button>}
    {!running&&!starting&&!draft&&<Button kind="primary" icon="qr" disabled={danger} onClick={scan}>Scan again</Button>}
    <Button onClick={()=>{release();navigate('/checkout');}}>{running||starting?'Cancel scan':'Back to checkout'}</Button>
    <Note>Check recipient and amount in your UPI app. Never say your PIN.</Note>
  </Screen>;
  return <Screen title="See with Riri" icon="eye" tone="visual" subtitle="One camera for your surroundings, print and questions.">
    <div className={'see-lens '+(running?'on':'')}>
      <video ref={cam.videoRef} muted playsInline aria-hidden/>
      {!running && <div className="see-off"><span className="lens-ring" aria-hidden/><strong>{starting?'Starting camera…':'Ready when you are'}</strong></div>}
      {running && <div className="see-meter">{rehearsal?'Sample':turning?'Turning':reading?'Reading…':held?'Steady':'Live'} · {voice.on?(voice.suspended?'Voice paused':wake==='waiting'?'Say Hey Riri':wake==='ready'?'Say one command':'Voice on'):road?'Road sounds':rehearsal?'Camera off':'Camera'} · {rehearsal?(reading?'Reading…':held?'Steady':'Practice'):basis==='travel'?'Travel direction':'Camera direction'}</div>}
    </div>
    {running||starting ? <div className="button-row">
      <Button kind="danger" onClick={release}>End session</Button>
      <Button icon="mic" onClick={voiceMode}>{voice.on?'Mute voice input':'Listen to me'}</Button>
    </div>:<div className="see-start">
      <Button kind="primary" big icon="mic" onClick={()=>void start(true)}>Start camera and voice</Button>
      <Button icon="camera" onClick={()=>void start(false)}>Start camera</Button>
      {voice.on&&<Button icon="mic" onClick={voiceMode}>Voice control on · Mute</Button>}
    </div>}
    {cam.error && <Note kind="warn">{cam.error}</Note>}
    {voice.error && <Note kind="warn">{voice.error}</Note>}
    {danger && <p className="see-danger" role="alert">{event?.message}</p>}
    {review}
    {practice && <Button kind="primary" onClick={()=>navigate('/pay')}>Practice checkout</Button>}
    {!!reply && !danger&& !draft && <p className="see-reply" role="status">{reply}</p>}
    {running && <><p className="muted">{scene||'Loading local detection…'}</p>
      {depth && <p className="small muted">{depth}</p>}
      <div className="see-actions">
        <Button icon="eye" onClick={()=>say(scene)}>Describe</Button>
        <Button icon="target" onClick={()=>ask('what is approaching')}>What is approaching?</Button>
        <Button icon="book" onClick={()=>requestView('read')}>Read now</Button>
        <Button icon="book" onClick={()=>requestView('handwriting')}>Read handwriting</Button>
        {scanning?<Button icon="x" onClick={cancelScan}>Cancel scan</Button>:<Button icon="qr" onClick={scan}>Scan &amp; pay</Button>}
        <Button icon="sound" onClick={()=>say(reply||scene)}>Repeat answer</Button>
      </div>
      {scanning&&!draft&&<p role="status">Scanning for a UPI address QR. Walking alerts are still on.</p>}
      <Toggle label="Clock directions" checked={clock} onChange={setClock} hint="Describe locations like 2 o’clock in place of left and right. Walking warnings keep their usual directions."/>
      {!rehearsal&&<Toggle label="Align to movement" checked={useGps} onChange={setGps} hint="Use GPS when moving. Otherwise sides follow the camera."/>}
      {useGps&&geo.error&&<Note>{geo.error}</Note>}
      {!rehearsal&&<Toggle label="Road sound alerts" hint="Listen for horns and sirens instead of voice commands. Use End session to stop." checked={road&&!voice.on} onChange={v=>{if(v)requestVoiceControl(false);setRoad(v);}}/>}
      {road && <p role="status">{roadStatus}</p>}
      {!rehearsal&&<Toggle label="Face and expression cues" hint="Ask permission first. Matches require separate consent." checked={faceOn} onChange={setFace}/>}
      {faceOn&&!draft&&<Card><p>{faces.status}</p><KnownPeople video={cam.videoRef} running={running}/></Card>}
      <Toggle label="Remember steady scenes" hint={rehearsal?'Practice sightings disappear when you exit practice.':'Save supported object labels locally. Off at session end. No images or identities.'} checked={memory} onChange={value=>{setObservationMemory(value);if(!value)setPlace('');}}/>
      {memory && <Field label="Current place (optional)" value={place} onChange={setPlace}/>}
      <More title="Find a kiosk button"><Field label="Button label" value={target} onChange={setTarget}/>
        <Button disabled={!target.trim()} onClick={()=>locateLabel(target)}>Locate button</Button>
        <Button onClick={()=>navigate('/kiosk')}>Guided kiosk tasks</Button>
      </More>
    </>}
    {!draft&&!danger&&<PersonalItems video={cam.videoRef} running={running} steady={held} blocked={!!draft||danger||scanning} memory={memory} place={place} say={say} teaching={setTeaching}/>}
    {!draft&&<Card>
      <h2>Automatic feedback</h2>
      <Toggle label="Read steady print aloud" checked={autoRead} onChange={setRead}/>
      <Toggle label="Describe changes" hint="Brief cues for new nearby items. Say Describe for the full view. Obstacle alerts stay on." checked={narrate} onChange={setNarrate}/>
      <p className="small muted">These choices are saved. Say “alerts only” for quiet walking. You can still ask “What is approaching?” or “Where is the chair?”</p>
    </Card>}
    {!running && <p className="muted">{p.offlineSpeech?(p.language==='hi-IN'?'हिंदी आवाज़ पहचान ऑफ़लाइन है।':'English speech recognition runs offline.'):'Speech recognition may use your device’s online service.'} Camera frames stay on this device. Keep private screens out of view.</p>}
    <Card>
      <h2 className="card-title">Ask or remember</h2>
      {running&&<p>Try “What is getting closer?”, “What is moving away?” or “Where is the chair?”</p>}
      <p>Try “Remember my keys are on the table” or “Where are my keys?”</p>
      {running&&<p className="muted">After reading, say “Summarize page” or “Ask page” followed by a question.</p>}
      <Field label="Question or note" value={note} onChange={setNote}/>
      <div className="button-row">
        <Button disabled={!note.trim()} onClick={()=>ask(note)}>Ask</Button>
        <Button disabled={!note.trim()} onClick={()=>remember(note)}>Remember</Button>
        <Button onClick={()=>navigate('/memory')}>Saved memories</Button>
      </div>
    </Card>
    {!rehearsal&&canUseBank()&& !running && <More title="Payment voice check"><VoiceCheck/></More>}
    <Note>Distances are estimates. Riri can miss traffic, stairs and drops. Continue to use your usual mobility aid. Stop before reading or paying.</Note>
  </Screen>;
}
