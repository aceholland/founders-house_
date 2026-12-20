import {useEffect,useRef,useState} from 'react';
import jsQR from 'jsqr';
import {Button,Note,Screen} from '../../ui/kit';
import {feedback,Priority,useCaption,onStopAll} from '../../core/feedback';
import {getProfile} from '../../core/profile';
import {speak} from '../../core/speech';
import {useVoiceActions} from '../../core/voice';
import {type BankDraft} from '../see/checkout';
import {CheckoutReview} from '../see/CheckoutReview';
import {reviewImage} from './sampleImage';

// This QR contains only a local practice token and no payment URI.
export default function PracticeReview(){
  const image=useRef<HTMLImageElement>(null);
  const [draft,set]=useState<BankDraft|null>(null);
  const [message,show]=useState('');
  const {event}=useCaption(),urgent=event?.priority===Priority.DANGER;
  function say(text:string){
    if(feedback.current?.priority===Priority.DANGER)return;
    show(text);
    if(getProfile().speech)void speak(text,{interrupt:true});
  }
  function close(text:string){set(null);say(text);}
  useEffect(()=>onStopAll(()=>{set(null);show('');}),[]);
  useEffect(()=>{if(urgent){set(null);show('');}},[urgent]);
  function scan(){
    if(urgent||draft||document.hidden)return;
    const img=image.current;
    if(!img?.naturalWidth){say('Image not ready. Try again.');return;}
    const canvas=document.createElement('canvas');
    canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;
    const context=canvas.getContext('2d')!;
    context.drawImage(img,0,0);
    const pixels=context.getImageData(0,0,canvas.width,canvas.height);
    if(jsQR(pixels.data,pixels.width,pixels.height)?.data!=='RIRI:DEMO:EXAMPLE:REVIEW'){
      say('Could not read the sample. Nothing was sent.');return;
    }
    set({pn:'Example Store',pa:'riri_demo@invalid',amount:'',nonce:'practice',expires:Date.now()+120000});
    say('Practice only. Example Store. Enter the amount or say amount two hundred.');
  }
  useVoiceActions('Practice QR review',[{say:['scan sample','scan sample code','try again'],run:scan}]);
  return <Screen title="Sample QR review" tone="visual" icon="qr">
    <Note>Practice only. No camera, bank app or money transfer. Never enter a PIN.</Note>
    {!draft&&<><img ref={image} src={reviewImage} alt="Example Store practice QR" width={158} style={{margin:'0 auto',maxWidth:'100%'}}/>
      <Button big kind="primary" icon="qr" onClick={scan} disabled={urgent}>Scan sample code</Button></>}
    {draft&&!urgent&&<CheckoutReview sample draft={draft} beforeOpen={()=>{}} say={say} close={close}/>}
    {!!message&&!urgent&&<p role="status" className="see-reply">{message}</p>}
  </Screen>;
}
