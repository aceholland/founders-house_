import { ReactNode, useEffect, useRef, useState } from 'react';
import { Priority, repeatLast, stopAll, useCaption } from '../core/feedback';
import { callContact, hasContact, messageContact, useContactDraft, clearContactDraft } from '../core/contact';
import { navigate, useRoute } from '../core/nav';
import { useProfile } from '../core/profile';
import { canListen, listen, Listener } from '../core/speech';
import { handleUtterance, startVoiceControl, stopVoiceControl, useVoiceActions, useVoiceState } from '../core/voice';
import { useControl } from '../modules/control/engine';
import { Icon } from './Icon';
import { cancelTask, useTask } from '../core/task';
import { useCopy } from '../core/i18n';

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

const SUGGESTIONS = ['Plan my trip','Read text','Sound alerts','Scan and pay','Open routes','Read or describe'];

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
    if (result.startsWith('Opening ') && location.hash === '#'+path) { onClose(); return; }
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
      onError: (message) => { if (generation.current === epoch) { setReply(message); setHearing(false); } }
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
    <div className="chips">
      {(task.status === 'choosing' ? task.choices.map(c=>c.label) : SUGGESTIONS).map(s =>
        <button key={s} className="chip" onClick={()=>submit(s)}>{s}</button>)}
    </div>
    <p className="muted small">English या हिन्दी · Speech recognition may need a connection. You can always type.</p>
  </Sheet>;
}

export function HelpSheet({open, onClose}: {open:boolean; onClose:()=>void}) {
  return open ? <HelpSheetBody onClose={onClose}/> : null;
}

function HelpSheetBody({onClose}: {onClose:()=>void}) {
  const p = useProfile();
  const draft = useContactDraft();
  useVoiceActions('Help', [
    { say:['call','फोन करो'], run:callContact },
    { say:['message','text'], run:()=>messageContact() },
    { say:['cancel','close'],run:onClose }
  ]);
  return <Sheet title="Get help" onClose={onClose}>
    <p>This prototype only prepares a draft. It cannot call anyone or send messages.</p>
    {draft ? <div className="card" role="status">
      <strong>{draft.recipient || 'Sample contact'} · {draft.via}</strong><p>{draft.body}</p>
      <p className="muted small">Draft only · Nothing sent</p>
      <button className="btn btn-secondary" onClick={clearContactDraft}>Discard draft</button>
    </div> : <>
      <button className="btn btn-primary" onClick={()=>messageContact()}><Icon name="chat"/> Draft a message {hasContact() ? 'to '+(p.contactName || p.contactPhone) : ''}</button>
      <button className="btn btn-secondary" onClick={callContact}><Icon name="phone"/> Preview call request</button>
    </>}
    <button className="btn btn-secondary" onClick={()=>{onClose(); navigate('/settings?section=contact');}}>Trusted contact</button>
    <button className="btn btn-ghost" onClick={()=>{onClose();navigate('/howto');}}>How to use Riri</button>
  </Sheet>;
}

/* ---------- Voice control indicator ---------- */

export function VoiceIndicator() {
  const v = useVoiceState();
  const p = useProfile();
  if (!p.voiceControl && !v.on) return null;
  return (
    <button className={`voice-pill ${v.on ? 'on' : ''}`} onClick={() => (v.on ? stopVoiceControl() : startVoiceControl())}
      aria-label={v.on ? 'Voice control is listening. Tap to pause.' : 'Voice control paused. Tap to listen.'}>
      <Icon name="mic" size={16} /><span>{v.on ? (v.heard ? `“${v.heard.slice(0, 32)}”` : 'Listening') : v.error ? 'Voice paused' : 'Tap to listen'}</span>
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
