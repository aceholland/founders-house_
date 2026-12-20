import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { useEffect, useRef, useState } from 'react';
import { feedback, onStopAll, Priority, useCaption } from '../../core/feedback';
import { vibrate } from '../../core/haptics';
import { ownResource, type ResourceOwner } from '../../core/resources';
import { isSpeaking, speak, stopSpeaking } from '../../core/speech';
import { requestVoiceControl } from '../../core/voice';
import { Button, Note, Toggle } from '../../ui/kit';

type CheckState = 'off' | 'enrolled' | 'unavailable';
interface NativeVoice {
  status(): Promise<{state:string}>;
  checkPermissions(): Promise<{microphone:string}>;
  requestPermissions(): Promise<{microphone:string}>;
  issue(input: {purpose:string; enroll:boolean; consent:true}): Promise<{id:string; phrase:string}>;
  addListener(event:'listening', fn:(data:{id:string})=>void): Promise<PluginListenerHandle>;
  capture(input:{id:string; consent:true}): Promise<{proof?:string; enrolled?:boolean; samples?:number}>;
  cancel(): Promise<void>;
  revoke(input:{confirm:true}): Promise<void>;
}
const native = registerPlugin<NativeVoice>('VoiceCheck');

export async function voiceCheckStatus(): Promise<CheckState> {
  try {
    if (!Capacitor.isPluginAvailable('VoiceCheck')) return 'unavailable';
    const {state} = await native.status();
    return state === 'off' || state === 'enrolled' ? state : 'unavailable';
  } catch { return 'unavailable'; }
}

function cancelNative() {
  if (Capacitor.isPluginAvailable('VoiceCheck')) void native.cancel().catch(()=>undefined);
}
// A proof outlives its challenge UI until the separate UPI review action.
onStopAll(cancelNative);
if (typeof window !== 'undefined') window.addEventListener('hashchange', cancelNative);

type Props = { purpose?:undefined; onVerified?:undefined } | { purpose:string; onVerified:(proof:string)=>void };
export function VoiceCheck({purpose,onVerified}:Props) {
  const enrolling = purpose === undefined;
  const [state,setState] = useState<CheckState|'loading'>('loading');
  const [consent,setConsent] = useState(false);
  const [busy,setBusy] = useState(false);
  const [phrase,setPhrase] = useState('');
  const [progress,setProgress] = useState(0);
  const [message,setMessage] = useState('');
  const [deleting,setDeleting] = useState(false);
  const mounted = useRef(false);
  const session = useRef<ResourceOwner|null>(null);
  const mic = useRef<ResourceOwner|null>(null);
  const caption = useCaption();

  function reset() {
    session.current?.release();
    if (mounted.current) {
      setProgress(0); setBusy(false); setConsent(false); setPhrase(''); setDeleting(false); setMessage('');
    }
  }
  useEffect(()=>{
    mounted.current = true;
    let current = true;
    void voiceCheckStatus().then(status=>{ if (current) setState(status); });
    const off = onStopAll(reset);
    return ()=>{ mounted.current = current = false; off(); reset(); };
  },[purpose]);
  useEffect(()=>{
    if (caption.event?.priority === Priority.DANGER) reset();
  },[caption]);

  async function start() {
    if (!consent || busy || mic.current || !mounted.current || feedback.current?.priority === Priority.DANGER) return;
    if (enrolling ? state !== 'off' : state !== 'enrolled' || !purpose) return;
    const hash = location.hash;
    requestVoiceControl(false);
    const owner = session.current ?? ownResource('voice check', {exclusive:true});
    if (!owner.active) return;
    if (!session.current) {
      session.current = owner;
      const timeout = setTimeout(owner.release, 240000);
      owner.cleanup(()=>{
        clearTimeout(timeout);
        // Completion detaches the owner before releasing it. Every other
        // release invalidates pending capture, partial samples and any proof.
        if (session.current !== owner) return;
        session.current = null;
        if (mic.current && isSpeaking() && feedback.current?.priority !== Priority.DANGER) stopSpeaking();
        mic.current?.release();
        cancelNative();
        if (mounted.current) {
          setBusy(false); setProgress(0); setConsent(false); setPhrase(''); setMessage('Voice check stopped.');
        }
      });
    }
    const input = ownResource('microphone',{exclusive:true});
    mic.current = input;
    input.cleanup(()=>{
      if (mic.current === input) { mic.current = null; owner.release(); }
    });
    const active = ()=>mounted.current && owner.active && input.active && location.hash === hash &&
      !document.hidden && feedback.current?.priority !== Priority.DANGER;
    if (!active()) { owner.release(); return; }
    setBusy(true);
    setMessage('Preparing microphone…');
    let listener: PluginListenerHandle|undefined;
    try {
      let {microphone} = await native.checkPermissions();
      if (!active()) return;
      if (microphone === 'prompt' || microphone === 'prompt-with-rationale') {
        microphone = (await native.requestPermissions()).microphone;
      }
      if (!active()) return;
      if (microphone !== 'granted') throw new Error();
      const challenge = await native.issue({purpose:purpose ?? '', enroll:enrolling, consent:true});
      if (!active()) return;
      listener = await native.addListener('listening',event=>{
        if (active() && event.id === challenge.id) {
          vibrate([140,80,140]);
          setMessage('Listening. Repeat the phrase now.');
        }
      });
      if (!active()) return;
      const remove = listener;
      input.cleanup(()=>{ void remove.remove().catch(()=>undefined); });
      listener = undefined;
      setPhrase(challenge.phrase);
      setMessage('Wait for two vibrations, then repeat the phrase.');
      await speak('After two vibrations repeat these words. '+challenge.phrase,
        {interrupt:true,force:true,lang:'en-US'});
      if (!active() || isSpeaking()) return;
      setMessage('Starting offline speech recognition…');
      const result = await native.capture({id:challenge.id, consent:true});
      if (!active()) return;
      const complete = enrolling ? result.enrolled === true && result.samples === 3 : !!result.proof;
      if (!complete && (!enrolling || ![1,2].includes(result.samples ?? 0))) throw new Error();
      mic.current = null;
      input.release();
      setPhrase(''); setBusy(false);
      if (!complete) {
        setProgress(result.samples!);
        setMessage('Sample '+result.samples+' of 3 saved temporarily. Start the next phrase.');
        return;
      }
      session.current = null;
      owner.release();
      setConsent(false); setProgress(0);
      if (enrolling) {
        setState('enrolled'); setMessage('Voice check is on for future UPI reviews.');
      } else {
        onVerified(result.proof!);
      }
    } catch {
      if (active()) {
        owner.release();
        setMessage('Voice check incomplete. Check microphone access and repeat every word in a quiet place.');
        void voiceCheckStatus().then(s=>{ if (mounted.current) setState(s); });
      }
    } finally {
      if (listener) void listener.remove().catch(()=>undefined);
      if (mic.current === input) owner.release();
    }
  }

  async function revoke() {
    if (!enrolling || !deleting || busy) return;
    setBusy(true);
    try {
      await native.revoke({confirm:true});
      if (mounted.current) { setState('off'); setMessage('Voice template deleted. Voice check is off.'); }
    } catch {
      if (mounted.current) { setState('unavailable'); setMessage('Deletion could not be verified. Try again.'); }
    } finally { if (mounted.current) { setDeleting(false); setBusy(false); } }
  }

  const canCheck = enrolling ? state==='off' : state==='enrolled';
  return <section className="stack" aria-label="Local voice check">
    <h3>{enrolling?'Payment voice check':'Check my voice'}</h3>
    <p>Experimental English speaker matching can make mistakes. Your UPI app always handles payment approval.</p>
    {state==='loading' && <p>Checking availability…</p>}
    {(state==='unavailable' || (!enrolling && state==='off')) &&
      <Note kind="warn">Voice status unavailable or changed. No payment app will open from this review.</Note>}
    {canCheck && <>
      <Toggle label={enrolling?'I consent to storing my voice template on this phone':'I consent to comparing my voice for this review'}
        hint={enrolling?'Three phrases create one encrypted biometric template. Riri discards the audio. Delete the template here at any time.':'Riri checks both the phrase and your saved template offline. The check is valid once for 45 seconds.'}
        checked={consent} onChange={v=>v?setConsent(true):reset()}/>
      {phrase && <p className="big-readout" lang="en">{phrase}</p>}
      <div className="button-row">
        <Button kind="primary" disabled={!consent || busy} onClick={()=>void start()}>
          {enrolling?'Record phrase '+(progress+1)+' of 3':'Hear and repeat phrase'}
        </Button>
        {(busy || progress>0) && <Button onClick={reset}>Stop voice check</Button>}
      </div>
    </>}
    {enrolling && state==='enrolled' && <p>On. Riri checks a new phrase before each UPI review. No recordings are saved.</p>}
    {enrolling && (state==='enrolled'||state==='unavailable') && (deleting ? <>
      <Note kind="warn">Deleting the template turns off this check for future reviews.</Note>
      <div className="button-row">
        <Button disabled={busy} kind="danger" onClick={()=>void revoke()}>Confirm deletion</Button>
        <Button disabled={busy} onClick={()=>setDeleting(false)}>Keep template</Button>
      </div>
    </> : <Button kind="danger" onClick={()=>setDeleting(true)}>Delete voice template</Button>)}
    <p role="status">{message}</p>
  </section>;
}
