import { Capacitor, registerPlugin } from '@capacitor/core';
import { useEffect, useRef, useState } from 'react';
import { Button, Card, Field, Note } from '../../ui/kit';
import { feedback, Priority } from '../../core/feedback';
import { reviewAmount, useVoiceActions, useVoiceState } from '../../core/voice';
import { canListen, isSpeaking, listen, type Listener } from '../../core/speech';
import { currentResources } from '../../core/resources';
import { BankDraft, canHandoff, inr, purposeOf, singleSpokenAmount } from './checkout';
import { VoiceCheck, voiceCheckStatus } from './VoiceCheck';
import { normalizeDigits } from '../payment/amount';

const bank=registerPlugin<{
  review(input:BankDraft & {voiceProof:string;purpose:string}):Promise<{opened:boolean}>;
  cancelReview(input:{nonce:string}):Promise<void>;
}>('RiriBank');
export const canUseBank=()=>Capacitor.isPluginAvailable('RiriBank');
export function CheckoutReview({draft,close,beforeOpen,say,sample=false}:{draft:BankDraft;close:(m:string)=>void;beforeOpen:()=>void;say:(m:string)=>void;sample?:boolean}) {
  const [input,setInput]=useState('');
  const [amount,setAmount]=useState(draft.amount);
  const [state,setState]=useState<'loading'|'off'|'enrolled'|'unavailable'>('loading');
  const [proof,setProof]=useState('');
  const [busy,setBusy]=useState(false);
  const [checking,setChecking]=useState(false);
  const [problem,setProblem]=useState('');
  const voice=useVoiceState();
  const mic=useRef<Listener|null>(null);
  const [listening,setListening]=useState(false);
  const handleSpeech=useRef<(text:string)=>void>(()=>{});
  const heading=useRef<HTMLHeadingElement>(null);
  const live=useRef(false), pending=useRef(false);
  const payment={...draft,amount};
  const purpose=purposeOf(payment);
  const message='Unverified QR. '+draft.pn+', UPI address '+draft.pa+'. '+(amount?'₹'+amount+'. Verify in your UPI app. Say “review payment” or “cancel payment”.':'Enter the price or say “amount” followed by the number of rupees.');
  useEffect(()=>{
    live.current=true;
    heading.current?.focus({preventScroll:true});
    heading.current?.scrollIntoView({block:'start'});
    const timer=window.setTimeout(()=>{if(!pending.current)close('Payment review expired. Scan again.');},Math.max(0,draft.expires-Date.now()));
    if(sample)setState('off');
    else voiceCheckStatus().then(s=>{if(live.current)setState(s);}).catch(()=>{if(live.current)setState('unavailable');});
    return ()=>{
      live.current=false;clearTimeout(timer);stopReviewMic();
      if(pending.current)void bank.cancelReview({nonce:draft.nonce}).catch(()=>{});
    };
  },[draft.nonce]);
  // A one-review listener only. Never replace or stop a user's existing
  // voice session. A final handoff still goes through the native approval.
  function stopReviewMic(){
    const owned=mic.current;
    mic.current=null;
    owned?.stop();
    if(live.current)setListening(false);
  }
  function startReviewMic(){
    if(voice.on||pending.current||checking||mic.current||document.hidden||feedback.current?.priority===Priority.DANGER)return;
    if(currentResources().includes('microphone'))return fail('Another feature is using the microphone. Stop it or type the amount.');
    setProblem('');
    mic.current=listen({
      continuous:true,
      onText:(text,final)=>{
        if(!final||!live.current||!mic.current||isSpeaking()||document.hidden||document.querySelector('dialog[open]')||
           pending.current||feedback.current?.priority===Priority.DANGER)return;
        handleSpeech.current(text);
      },
      onEnd:()=>{mic.current=null;if(live.current)setListening(false);},
      onError:text=>{if(live.current)fail(text);}
    });
    setListening(!!mic.current);
  }
  handleSpeech.current=text=>{
    const command=text.trim().toLowerCase().replace(/[.!?।]$/,'');
    if(/^(?:cancel|cancel payment|cancel review|no|नहीं|रद्द करें|भुगतान रद्द करें)$/.test(command))return close('Payment review cancelled.');
    if(/^(?:repeat|repeat payment|read payment|भुगतान दोहराएं)$/.test(command))return say(message);
    if(/^(?:edit amount|change amount|राशि बदलें)$/.test(command))return edit();
    if(/^(?:amount|राशि|रकम) /.test(command))return setValue(singleSpokenAmount(reviewAmount(command)??'')??'');
    if(/^(?:review payment|open payment app|भुगतान देखें)$/.test(command))return void open();
    fail(amount?'Say “review payment” or “cancel payment”.':'Say “amount” followed by one price, or “cancel payment”.');
  };
  function fail(text:string){setProblem(text);say(text);}
  function edit(){
    if(!live.current||pending.current)return;
    if(draft.amount)return fail('The QR sets the amount. Cancel and ask for another QR to change it.');
    setProof('');setChecking(false);setProblem('');setAmount('');setInput('');
    say('Enter a new amount or say amount followed by the number of rupees.');
  }
  function setValue(v:string){
    if(!live.current||pending.current)return;
    if(amount)return fail(draft.amount?'The QR sets the amount. Cancel to change it.':'Say “change amount” first.');
    const a=inr(normalizeDigits(v));
    if(!a)return fail('Enter one positive amount with up to two decimal places. For example, 200.50.');
    setProblem('');setAmount(a);setProof('');setChecking(false);
    say('₹'+a+' to '+draft.pn+', '+draft.pa+'. Say “review payment”, “change amount” or “cancel payment”.');
  }
  async function open(){
    if(!live.current||pending.current||document.hidden||document.querySelector('dialog[open]'))return;
    if(feedback.current?.priority===Priority.DANGER){close('Payment review cancelled.');return;}
    if(!amount)return fail('Add the amount first. Say “amount” followed by the number of rupees.');
    if(!canHandoff(payment))return close('Payment review expired. Scan again.');
    if(sample||draft.nonce==='practice'){
      stopReviewMic();
      return close('Practice review complete. No app opened. ₹0 sent.');
    }
    if(!canUseBank()||state==='unavailable'||state==='loading')return fail('Payment handoff unavailable. No action taken.');
    stopReviewMic();
    setProblem('');
    if(state==='enrolled' && !proof){if(!checking){setChecking(true);beforeOpen();}return;}
    pending.current=true;setBusy(true);beforeOpen();
    try{
      const result=await bank.review({...payment,purpose,voiceProof:proof});
      pending.current=false;
      if(live.current)close(result.opened?'Check the payment app for status before trying again.':'Review cancelled. No app opened.');
    }catch(error){
      pending.current=false;
      if(!live.current)return;
      const reason=error instanceof Error ? error.message : '';
      if(reason==='No UPI app')return close('No UPI app found. Set up a trusted UPI app on this phone, then scan again.');
      if(reason==='Fresh review required'||reason==='Invalid review')return close('This review or voice check expired. Scan again.');
      if(reason==='Review unavailable')return close('Return to Riri and turn off screen narration before scanning again.');
      close('Could not open a payment app. Check your UPI app before retrying.');
    }
  }
  useVoiceActions('',[
    {say:['cancel payment','cancel review','dismiss payment','भुगतान रद्द करें'],run:()=>{if(!pending.current)close('Payment review cancelled.');}},
    {say:['repeat payment','read payment','भुगतान दोहराएं'],run:()=>say(message)},
    {say:['change amount','edit amount','राशि बदलें'],run:edit},
    {say:['amount','राशि','रकम'],acceptsRest:true,run:r=>setValue(singleSpokenAmount(r)??'')},
    {say:['open payment app','review payment','भुगतान देखें'],run:()=>void open()}
  ]);
  return <Card className="bank-review"><h2 tabIndex={-1} ref={heading}>{sample?'Practice UPI review':'Review UPI request'}</h2>
    <p style={{overflowWrap:'anywhere'}}>{message}</p>
    {!amount && <form onSubmit={e=>{e.preventDefault();setValue(input);}}>
      <Field label="Amount in rupees" inputMode="decimal" value={input} onChange={v=>{setInput(v);setProblem('');}}/>
      <Button type="submit" kind="primary">Review amount</Button>
    </form>}
    {amount && !draft.amount && <Button disabled={busy} onClick={edit}>Change amount</Button>}
    {problem && <p role="alert">{problem}</p>}
    <Note kind="warn">The QR label can be false. Check the address and bank-verified name in the app you trust. Never tell Riri a PIN.</Note>
    {!voice.on&&!busy&&!checking&&canListen()&&<>
      <Button icon="mic" onClick={listening?stopReviewMic:startReviewMic}>{listening?'Stop listening':'Use voice for this review'}</Button>
      <p role="status" className="small muted">{listening?'Listening for a payment command.':'Optional. Speech recognition may use an online service.'}</p>
    </>}
    {voice.on&&<p className="small muted">Voice control is on.</p>}
    {checking && !proof && <VoiceCheck key={purpose} purpose={purpose} onVerified={p=>{if(live.current){setProof(p);say('Voice check complete. Select review to continue.');}}}/>}
    {state==='unavailable' && <p>Voice verification unavailable. Handoff is locked.</p>}
    <div className="button-row">
      {amount && <Button kind="primary" disabled={busy||(checking&&!proof)||state==='loading'||state==='unavailable'} onClick={()=>void open()}>{sample?'Finish practice review':state==='enrolled'&&!proof?'Check my voice':'Review in UPI app'}</Button>}
      <Button onClick={()=>close('Payment review cancelled.')} disabled={busy}>Cancel review</Button>
    </div>
  </Card>;
}
