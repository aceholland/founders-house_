import { useEffect, useRef, useState } from 'react';
import { Priority, repeatLast, stopAll, useCaption } from '../core/feedback';
import { callContact, hasContact, messageContact } from '../core/contact';
import { navigate, useRoute } from '../core/nav';
import { useProfile } from '../core/profile';
import { canListen, listen, Listener, speak } from '../core/speech';
import { handleUtterance, startVoiceControl, stopVoiceControl, useVoiceActions, useVoiceState } from '../core/voice';
import { useControl } from '../modules/control/engine';
import { Icon } from './Icon';

/* ---------- Alert layer: captions for every alert, and the full-screen STOP shield ---------- */

export function AlertLayer() {
  const { event, at } = useCaption();
  const profile = useProfile();
  const { path } = useRoute();
  const [dismissed, setDismissed] = useState<number | null>(null);
  useEffect(() => { setDismissed(null); }, [event?.key]);
  if (!event || !profile.captions && event.priority !== Priority.DANGER) return null;
  // Guide and Sound already show the current alert in large text; avoid repeating it on top.
  if ((path === '/guide' || path === '/sound') && event.priority !== Priority.DANGER) return null;
  if (event.priority === Priority.DANGER && dismissed !== at) {
    return (
      <div className="shield" role="alertdialog" aria-live="assertive" aria-label={event.message} onClick={() => setDismissed(at)}>
        <div className="shield-inner">
          <Icon name="alert" size={56} />
          <p className="shield-word">{event.message.startsWith('STOP') ? 'STOP' : 'Danger'}</p>
          <p className="shield-msg">{event.message.replace(/^STOP,?\s*/, '')}</p>
          <button className="btn btn-secondary" autoFocus onClick={() => setDismissed(at)}>Hide alert</button>
          <button className="btn btn-primary" onClick={e => { e.stopPropagation(); stopAll(); }}>Stop everything</button>
        </div>
      </div>
    );
  }
  return (
    <div className={`banner banner-${event.priority === Priority.WARNING ? 'warn' : event.priority === Priority.DANGER ? 'danger' : 'info'}`} role="status" aria-live="polite">
      <Icon name={event.priority === Priority.INFO ? 'info' : 'alert'} />
      <span className="banner-text">{event.message}</span>
      <button className="icon-btn" onClick={repeatLast} aria-label="Repeat alert"><Icon name="repeat" size={20} /></button>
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

const SUGGESTIONS = ['What is in front of me?', 'Listen for horns', 'Read text', 'Where did I leave my keys?', 'Start hands-free control', 'Find an accessible route'];

export function AskSheet({ open, onClose, startListening }: { open: boolean; onClose: () => void; startListening: boolean }) {
  const [text, setText] = useState('');
  const [reply, setReply] = useState('');
  const [hearing, setHearing] = useState(false);
  const rec = useRef<Listener | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const submit = (t: string) => {
    if (!t.trim()) return;
    rec.current?.stop(); rec.current = null;
    const r = handleUtterance(t);
    setReply(r || 'Done.');
    if (!r.startsWith('Sorry')) onClose();
  };

  const mic = () => {
    if (hearing) { rec.current?.stop(); rec.current = null; setHearing(false); return; }
    setReply('Preparing microphone…');
    setHearing(true);
    rec.current = listen({
      onStatus: setReply,
      onText: (t, final) => { setText(t); if (final) { rec.current?.stop(); submit(t); } },
      onEnd: () => setHearing(false),
      onError: (m) => { setReply(m); setHearing(false); }
    });
  };

  useEffect(() => {
    if (!open) { rec.current?.stop(); rec.current = null; setText(''); setReply(''); setHearing(false); return; }
    if (startListening && canListen()) mic(); else setTimeout(() => input.current?.focus(), 50);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="ask-title" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-grip" />
        <div className="row-wrap"><h2 id="ask-title">Ask Guide</h2><button className="link-btn" onClick={onClose}>Close</button></div>
        <form className="ask-row" onSubmit={(e) => { e.preventDefault(); submit(text); }}>
          <input ref={input} value={text} onChange={(e) => setText(e.target.value)} placeholder="Type or speak a request" aria-label="Request" />
          {canListen() && (
            <button type="button" className={`mic ${hearing ? 'on' : ''}`} onClick={mic} aria-label={hearing ? 'Stop listening' : 'Speak'}>
              <Icon name="mic" size={24} />
            </button>
          )}
          <button type="submit" className="btn btn-primary" disabled={!text.trim()}>Send</button>
        </form>
        {reply && <p className="reply" role="status">{reply}</p>}
        <details className="directory"><summary>Example requests</summary>
          <div className="chips">{SUGGESTIONS.map((s) => <button key={s} className="chip" onClick={() => submit(s)}>{s}</button>)}</div>
        </details>
      </div>
    </div>
  );
}

/* ---------- Help sheet: trusted-contact fallback ---------- */

export function HelpSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const p = useProfile();
  return open ? <HelpSheetBody p={p} onClose={onClose} /> : null;
}

function HelpSheetBody({ p, onClose }: { p: ReturnType<typeof useProfile>; onClose: () => void }) {
  const open = true;
  useVoiceActions('Help', [
    { say: ['call', 'call now', 'फोन करो'], run: () => { callContact(); } },
    { say: ['message', 'send message', 'text', 'send location'], run: () => { void messageContact(); } },
    { say: ['whatsapp'], run: () => { void messageContact(undefined, 'whatsapp'); } },
    { say: ['cancel', 'close', 'never mind'], run: onClose }
  ]);
  useEffect(() => { if (open) speak(hasContact() ? `Help. Say call, or message, to reach ${p.contactName || 'your contact'}. Say cancel to close.` : 'No trusted contact is set up yet.', { interrupt: true, force: true }); }, [open]); // eslint-disable-line
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="help-title" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-grip" />
        <div className="row-wrap"><h2 id="help-title">Get help from a person</h2><button className="link-btn" onClick={onClose}>Close</button></div>
        {hasContact() ? (
          <div className="stack">
            <button className="btn btn-primary btn-big" onClick={() => callContact()}><Icon name="phone" /> <span>Call {p.contactName || p.contactPhone}</span></button>
            <button className="btn btn-secondary btn-big" onClick={() => messageContact()}><Icon name="chat" /> <span>Text my location</span></button>
            <button className="btn btn-ghost" onClick={() => messageContact(undefined, 'whatsapp')}><span>Send on WhatsApp</span></button>
          </div>
        ) : (
          <div className="stack">
            <p>Add someone you trust. Guide uses them for anything medical, financial or urgent, because AI alone is not reliable enough.</p>
            <button className="btn btn-primary btn-big" onClick={() => { onClose(); navigate('/settings?section=contact'); }}><span>Add a trusted contact</span></button>
          </div>
        )}
        <p className="muted small">In an emergency, call 112.</p>
      </div>
    </div>
  );
}

/* ---------- Voice control indicator ---------- */

export function VoiceIndicator() {
  const v = useVoiceState();
  const p = useProfile();
  if (!p.voiceControl && !v.on) return null;
  return (
    <button className={`voice-pill ${v.on ? 'on' : ''}`} onClick={() => (v.on ? stopVoiceControl() : startVoiceControl())}
      aria-label={v.on ? (v.heard.startsWith('Preparing') ? 'Preparing voice control. Tap to cancel.' : 'Voice control active. Tap to pause.') : (v.error || 'Voice control paused.') + ' Tap to listen.'}>
      <Icon name="mic" size={18} /><span role="status">{v.on ? v.heard || 'Preparing…' : v.error || 'Tap to listen'}</span>
    </button>
  );
}

/* ---------- Bottom bar: always-visible STOP ---------- */

export function BottomBar({ onAsk, onHelp }: { onAsk: (listen: boolean) => void; onHelp: () => void }) {
  const { path } = useRoute();
  const p = useProfile();
  const useMic = p.voiceControl && !p.needs.includes('hearing');
  return (
    <nav className="bottombar" aria-label="Main">
      <button className={`tab ${path === '/' ? 'on' : ''}`} onClick={() => navigate('/')}><Icon name="home" /><span>Home</span></button>
      <button className="tab" onClick={() => onAsk(useMic)}><Icon name={useMic ? 'mic' : 'chat'} /><span>Ask</span></button>
      <button className="tab stop" onClick={() => { stopAll(); speak('Stopped', { interrupt: true }); }} aria-label="Stop everything">
        <span className="stop-disc"><Icon name="stop" size={20} /></span><span>Stop</span>
      </button>
      <button className="tab" onClick={onHelp}><Icon name="phone" /><span>Help</span></button>
      <button className={`tab ${path === '/settings' ? 'on' : ''}`} onClick={() => navigate('/settings')}><Icon name="settings" /><span>Settings</span></button>
    </nav>
  );
}
