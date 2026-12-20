import { ReactNode, useEffect, useRef, useState } from 'react';
import { announce, Priority, repeatLast, stopAll, useCaption } from '../core/feedback';
import { callContact, hasContact, messageContact, useContactDraft, clearContactDraft } from '../core/contact';
import { navigate, useRoute } from '../core/nav';
import { useProfile } from '../core/profile';
import { canListen, listen, Listener, useWakeState } from '../core/speech';
import { handleUtterance, requestVoiceControl, useVoiceActions, useVoiceState } from '../core/voice';
import { useControl } from '../modules/control/engine';
import { Icon } from './Icon';
import { cancelTask, useTask } from '../core/task';
import { useCopy } from '../core/i18n';
import { liveActions, showAssistant } from '../core/assistant';
import {planGoal} from '../modules/companion/session';
import {recentSignals} from '../core/context5';

function endSession() {
  stopAll();
  navigate('/stopped');
}

/* ---------- Alert layer: captions for every alert, and the full-screen STOP shield ---------- */

export function AlertLayer() {
  const { event, at } = useCaption();
  const profile = useProfile();
  const { path } = useRoute();
  const [dismissed, setDismissed] = useState<number | null>(null);

  if (!event || event.key === 'practice-drop' || !profile.captions && event.priority !== Priority.DANGER) return null;
  // Guide and Sound already show the current alert in large text; avoid repeating it on top.
  if ((path === '/guide' || path === '/sound') && event.priority !== Priority.DANGER) return null;
  if (event.priority === Priority.DANGER && dismissed !== at) {
    return (
      <div className="shield" role="alertdialog" aria-live="assertive" aria-label={event.message}>
        <div className="shield-inner">
          <Icon name="alert" size={56} />
          <p className="shield-word">{event.message.startsWith('STOP') ? 'STOP' : 'Danger'}</p>
          <p className="shield-msg">{event.message.replace(/^STOP,?\s*/, '')}</p>
          <button autoFocus className="btn btn-secondary" onClick={() => setDismissed(at)}>Hide warning</button>
            {(path==='/see'||path==='/guide') && event.message.startsWith('STOP') &&
              <button className="btn btn-secondary" onClick={()=>handleUtterance('stop camera')}>Stop camera</button>}
          <button className="btn blush" onClick={endSession}>Stop all</button>
        </div>
      </div>
    );
  }
  if (dismissed === at) return null;
  return (
    <div className={`banner banner-${event.priority === Priority.WARNING ? 'warn' : event.priority === Priority.DANGER ? 'danger' : 'info'}`} role="status" aria-live="polite">
      <Icon name={event.priority === Priority.INFO ? 'info' : 'alert'} />
      <span className="banner-text">{event.message}</span>
      <button className="icon-btn" onClick={repeatLast} aria-label="Repeat alert"><Icon name="repeat" size={20} /></button>
      <button className="icon-btn" onClick={() => setDismissed(at)} aria-label="Dismiss alert"><Icon name="x" size={20}/></button>
    </div>
  );
}

/* ---------- Head pointer overlay (hands-free control) ---------- */

export function HeadPointer() {
  const c = useControl();
  if (!c.running || !c.cursor) return null;
  const r = 22;
  const circ = 2 * Math.PI * r;
  return (
    <div className="pointer" style={{ transform: `translate(${c.cursor.x - 28}px, ${c.cursor.y - 28}px)` }} aria-hidden>
      <svg width="56" height="56" viewBox="0 0 56 56">
        <circle cx="28" cy="28" r={r} className="pointer-ring" />
        <circle cx="28" cy="28" r={r} className="pointer-progress" strokeDasharray={circ} strokeDashoffset={circ * (1 - c.dwell)} transform="rotate(-90 28 28)" />
        <circle cx="28" cy="28" r="5" className="pointer-dot" />
      </svg>
    </div>
  );
}

/* ---------- Ask sheet: voice or typed requests go through the router ---------- */

function Sheet({ title, children, onClose }: {title:string; children:ReactNode; onClose:()=>void}) {
  const sheet = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = sheet.current!;
    const prior = document.activeElement as HTMLElement | null;
    dialog.showModal();
    (dialog.querySelector('input') ?? dialog.querySelector('button'))?.focus();
    return () => { dialog.close(); if (prior?.isConnected) prior.focus({preventScroll:true}); };
  }, []);
  return <dialog className="riri-dialog" ref={sheet} aria-labelledby="sheet-title" onCancel={e=>{e.preventDefault();onClose();}}
    onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
    <div className="sheet">
      <div className="row-between"><h2 id="sheet-title">{title}</h2>
        <button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x"/></button></div>
      {children}
      <button className="btn btn-primary" onClick={endSession}><Icon name="stop" size={20}/> Stop all</button>
    </div>
  </dialog>;
}

const SUGGESTIONS = ['Start seeing','Plan my trip','Read text','Sound alerts','Scan and pay','Open routes','Read or describe'];

export function AskSheet({ open, onClose, startListening }: { open: boolean; onClose: () => void; startListening: boolean }) {
  const [text, setText] = useState('');
  const [reply, setReply] = useState('');
  const [hearing, setHearing] = useState(false);
  const task = useTask();
  const {path} = useRoute();
  const t = useCopy();
  const rec = useRef<Listener | null>(null);
  const generation = useRef(0);

  const stopMic = () => {
    generation.current++;
    rec.current?.stop(); rec.current = null; setHearing(false);
  };
  const submit = (request: string) => {
    if (!request.trim()) return;
    stopMic();
    setText('');
    const result = handleUtterance(request, 'ask');
    if (result === 'Stopped everything.') { navigate('/stopped'); return; }
    // When the requested tool is already open no hashchange event will close this sheet.
    if (!result || result.startsWith('Opening ')) { onClose(); return; }
    setReply(result);
  };
  const mic = () => {
    if (hearing) { stopMic(); return; }
    const epoch = ++generation.current;
    setReply(''); setHearing(true);
    rec.current = listen({
      onText: (value, final) => {
        if (generation.current !== epoch) return;
        setText(value);
        if (final) submit(value);
      },
      onEnd: () => { if (generation.current === epoch) setHearing(false); },
      onError: (message) => { if (generation.current === epoch) { setReply(message); announce(message); setHearing(false); } }
    });
  };

  useEffect(() => {
    if (!open) return;
    setReply(''); setText('');
    const timer = window.setTimeout(() => { if (startListening && canListen()) mic(); }, 100);
    return () => { clearTimeout(timer); stopMic(); cancelTask(); };
  }, [open]);

  if (!open) return null;
  return <Sheet title={t('Ask Riri','रिरी से पूछें')} onClose={onClose}>
    <form className="ask-row" onSubmit={e => {e.preventDefault();submit(text);}}>
      <input value={text} onChange={e => setText(e.target.value)} placeholder={t('Type a request','अनुरोध लिखें')} aria-label="Request"/>
      {canListen() && <button type="button" className={hearing?'mic on':'mic'} onClick={mic} aria-label={hearing?'Stop listening':'Speak'}><Icon name="mic"/></button>}
      <button type="submit" aria-label="Submit request" className="icon-btn" disabled={!text.trim()}><Icon name="arrow"/></button>
    </form>
    {hearing && <p role="status">Listening…</p>}
    {reply && <p className="reply" role="status">{reply}</p>}
    {!['/pay','/checkout','/kiosk','/narrate'].includes(path)&&task.status!=='choosing'&&<div className="stack">
      <ButtonForPlanning text={text} stopMic={stopMic} onClose={onClose} onReject={setReply}/>
      {recentSignals().length>0&&<p className="small muted">Planning uses recent labels only. It closes this tool. Live alerts stop when you leave.</p>}
    </div>}
    <div className="chips">
      {(task.status === 'choosing' ? task.choices.map(c=>c.label) : SUGGESTIONS).map(s =>
        <button key={s} className="chip" onClick={()=>submit(s)}>{s}</button>)}
    </div>
    <p className="muted small">Speak listens once. Say “turn on voice control” for continuous commands. Recognition may use an online service. You can always type.</p>
  </Sheet>;
}

function ButtonForPlanning({text,stopMic,onClose,onReject}:{text:string;stopMic:()=>void;onClose:()=>void;onReject:(msg:string)=>void}){
  return <button className="btn btn-secondary" onClick={()=>{
    stopMic();
    if(text.trim()){
      const answer=planGoal(text);
      if(!answer.startsWith('Opening ')){onReject(answer);return;}
    }else navigate('/companion');
    onClose();
  }}><Icon name="route"/>{text.trim()?'Plan this request':'Open task planner'}</button>;
}

export function HelpSheet({open, onClose}: {open:boolean; onClose:()=>void}) {
  return open ? <HelpSheetBody onClose={onClose}/> : null;
}

function HelpSheetBody({onClose}: {onClose:()=>void}) {
  const p = useProfile();
  const draft = useContactDraft();
  const handoff=()=>{
    if(!draft||!liveActions()||!hasContact())return;
    const request=draft.via==='call'?'Dial trusted contact':draft.via+' trusted contact '+draft.body;
    onClose();showAssistant(request);
  };
  useVoiceActions('Help', [
    { say:['call','फोन करो'], run:callContact },
    { say:['message','text'], run:()=>messageContact() },
    { say:['review draft','review call'], run:handoff },
    { say:['cancel','close'],run:onClose }
  ]);
  return <Sheet title="Get help" onClose={onClose}>
    <p>{liveActions()?'Review your trusted contact here. You place the call or send the message in the other app.':'This prototype only prepares a draft. It cannot call anyone or send messages.'}</p>
    {draft ? <div className="card" role="status">
      <strong>{draft.recipient || 'Sample contact'} · {draft.via}</strong><p>{draft.body}</p>
      <p className="muted small">Draft only · Nothing sent</p>
      {liveActions()&&hasContact()&&<button className="btn btn-primary" onClick={handoff}>Review draft</button>}
      <button className="btn btn-secondary" onClick={clearContactDraft}>Discard draft</button>
    </div> : <>
      <button className="btn btn-primary" onClick={()=>messageContact()}><Icon name="chat"/> Draft a message {hasContact() ? 'to '+(p.contactName || p.contactPhone) : ''}</button>
      <button className="btn btn-secondary" onClick={callContact}><Icon name="phone"/> Preview call request</button>
      {liveActions()&&<button className="btn btn-secondary" onClick={()=>messageContact(undefined,'whatsapp')}>Draft WhatsApp message</button>}
    </>}
    <button className="btn btn-secondary" onClick={()=>{onClose(); navigate('/settings?section=contact');}}>Trusted contact</button>
    <button className="btn btn-ghost" onClick={()=>{onClose();navigate('/howto');}}>How to use Riri</button>
    <button className="btn btn-ghost" onClick={()=>{onClose();navigate('/tour');}}>Feature walkthrough</button>
  </Sheet>;
}

/* ---------- Voice control indicator ---------- */

export function VoiceStartButton() {
  const v = useVoiceState();
  const profile = useProfile();
  const t = useCopy();
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // Put the entry point within one keyboard or screen-reader action on cold launch.
    // Never request access or talk until the user chooses to start.
    if (!v.on && document.activeElement === document.body) button.current?.focus({preventScroll:true});
  }, []);
  const available = canListen();
  const toggle = () => {
    requestVoiceControl(!v.on);
    announce(v.on ? t('Voice control off.', 'आवाज़ से नियंत्रण बंद है।') :
      profile.wakePrefix ? 'Say Hey Riri, then one command. Say Stop all at any time.' :
      t('Voice control on. Say set up Riri, start seeing, all tools, help, or stop all.',
        'आवाज़ से नियंत्रण चालू है। रिरी सेट करें, लाइव विज़न खोलो, टूल्स खोलो या सब बंद करो बोलें।'));
  };
  return <div className="voice-start">
    <button type="button" className="btn btn-secondary" ref={button} aria-pressed={v.on} disabled={!available}
      aria-describedby="voice-notice" onClick={toggle}>
      <Icon name={v.on ? 'stop' : 'mic'} size={22}/>
      {v.on ? t('Turn off voice control', 'आवाज़ से नियंत्रण बंद करें') : t('Start voice control', 'आवाज़ से नियंत्रण शुरू करें')}
    </button>
    <p className="muted small" id="voice-notice" role="status">{!available
      ? t('Voice control is unavailable. Type in Ask Riri.', 'आवाज़ उपलब्ध नहीं है। रिरी से पूछें में लिखें।')
      : v.error || (profile.wakePrefix ? 'Say “Hey Riri” before each command. You can say “Stop all” without the wake phrase.' : v.on ? t('Say “help” for commands or “stop all” to finish.', 'कमांड के लिए “क्या बोलूं” या रोकने के लिए “सब बंद करो” कहें।')
        : t('Listens until stopped. Recognition may use an online service.', 'बंद करने तक सुनती है। आवाज़ पहचानने में इंटरनेट लग सकता है।'))}</p>
  </div>;
}

export function VoiceIndicator() {
  const v = useVoiceState();
  const p = useProfile();
  const wake=useWakeState();
  const hint=wake==='waiting'?'Say Hey Riri':wake==='ready'?'Say one command':'';
  const {path} = useRoute();
  // The live view already exposes mic status and controls alongside the camera.
  if (path === '/see') return null;
  if (!p.voiceControl && !v.on) return null;
  return (
    <button className={`voice-pill ${v.on ? 'on' : ''}`} onClick={() => requestVoiceControl(!v.on)}
      aria-label={v.suspended ? 'Only Stop all works during transcription. Tap to disable voice control.' : v.on ? (hint||'Voice control is listening')+'. Tap to turn off.' : 'Voice control paused. Tap to listen.'}>
      <Icon name="mic" size={16} /><span>{v.suspended ? 'Say “Stop all”' : v.on ? hint||(v.heard ? `“${v.heard.slice(0, 32)}”` : 'Listening') : v.error ? 'Voice paused' : 'Tap to listen'}</span>
    </button>
  );
}

/* ---------- Bottom bar: always-visible STOP ---------- */

export function BottomBar({ onAsk, onHelp }: { onAsk: (listen: boolean) => void; onHelp: () => void }) {
  const { path } = useRoute();
  const t = useCopy();
  return (
    <nav className="riri-dock" aria-label="Main">
      <button aria-current={path === '/' ? 'page':undefined} onClick={()=>navigate('/')}><Icon name="home"/>{t('Home','होम')}</button>
      <button onClick={()=>onAsk(false)}><Icon name="mic"/>{t('Ask','पूछें')}</button>
      <button className="stop-all" onClick={endSession}><span aria-hidden="true"><i/></span>{t('Stop all','बंद करें')}</button>
      <button onClick={onHelp}><Icon name="help"/>{t('Help','मदद')}</button>
      <button aria-current={path === '/settings' ? 'page':undefined} onClick={()=>navigate('/settings')}><Icon name="settings"/>{t('Settings','सेटिंग')}</button>
    </nav>
  );
}
