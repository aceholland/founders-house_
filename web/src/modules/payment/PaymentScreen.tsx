import { useEffect, useReducer, useRef, useState, type Dispatch } from 'react';
import jsQR from 'jsqr';
import { grabFrame, useCamera, useFrameLoop } from '../../core/camera';
import { feedback, onStopAll, Priority, stopAll, useCaption } from '../../core/feedback';
import { navigate } from '../../core/nav';
import { useProfile } from '../../core/profile';
import { canListen, isSpeaking, listen, speak, stopSpeaking, type Listener } from '../../core/speech';
import { useVoiceActions, useVoiceState } from '../../core/voice';
import { Icon } from '../../ui/Icon';
import { amountForSpeech, displayAmount, OUTCOMES, reply, sample, transition, TURN_MS, type Checkout, type Event, type Outcome } from './practice';
import './payment.css';

type Props<S extends Checkout['step']> = {
  state: Extract<Checkout, { step: S }>;
  dispatch: Dispatch<Event>;
  hindi: boolean;
};

const messages = {
  accepted: ['Practice complete.', 'अभ्यास पूरा हुआ।'],
  cancelled: ['Practice cancelled.', 'अभ्यास रद्द हुआ।'],
  expired: ['Practice review expired.', 'अभ्यास की समय सीमा समाप्त हुई।'],
  interrupted: ['Practice stopped.', 'अभ्यास रुक गया।'],
  declined: ['Practice declined.', 'अभ्यास अस्वीकृत हुआ।'],
  failed: ['Practice failed.', 'अभ्यास असफल रहा।'],
  pending: ['Practice pending.', 'अभ्यास लंबित है।'],
  unknown: ['Practice status unknown.', 'अभ्यास की स्थिति अज्ञात है।']
};

function blocked() {
  return document.hidden || feedback.current?.priority === Priority.DANGER;
}

export function PaymentScreen() {
  const [state, dispatch] = useReducer(transition, undefined, () => sample(Date.now()));
  const { language, speech } = useProfile();
  const hindi = language.startsWith('hi');
  const { revision } = state;
  const caption = useCaption();
  const title = useRef<HTMLHeadingElement>(null);
  const result = state.step === 'receipt' ? messages[state.status][hindi ? 1 : 0] : '';
  const zero = hindi ? 'शून्य रुपये भेजे गए।' : 'No money moved.';
  const interrupt = () => dispatch({ type: 'interrupt', revision, now: Date.now() });
  useEffect(() => onStopAll(interrupt), [revision]);
  useEffect(() => {
    if (blocked()) interrupt();
  }, [caption, revision]);
  useEffect(() => {
    // A browser switch can blur a tab before visibilitychange is sent.
    if (state.step === 'receipt') return;
    const onBlur = () => interrupt();
    const onFocus = (event: FocusEvent) => {
      if (event.target instanceof Element && event.target.closest('dialog[open]')) interrupt();
    };
    window.addEventListener('blur', onBlur);
    document.addEventListener('focusin', onFocus);
    return () => {
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('focusin', onFocus);
    };
  }, [revision, state.step]);
  useEffect(() => {
    if (blocked() || document.querySelector('dialog[open]')) return;
    title.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
    if (state.step === 'receipt' && state.status !== 'interrupted' && speech) {
      void speak(result + ' ' + zero, { interrupt: true });
    }
  }, [revision, result, speech, zero]);
  const next = (type: 'cancel' | 'sample' | 'edit') => dispatch({ type, revision, now: Date.now() });
  const home = () => navigate('/');
  const label = state.step === 'receipt' ? 'Practice result' : 'Practice only';
  const heading = result || (hindi ? 'भुगतान का अभ्यास' : 'Practice checkout');
  const props = { dispatch, hindi };
  return (
    <main className="screen pay-practice" aria-labelledby="screen-title">
      <div className="pay-crumb">
        <button className="pay-icon" aria-label="Back home" onClick={home}><Icon name="back" /></button>
        <span>{hindi ? 'केवल अभ्यास' : label}</span>
        {state.step === 'review' && <button className="pay-icon" aria-label="Repeat review" form="pay-repeat"><Icon name="repeat" /></button>}
      </div>
      {state.step === 'receipt' && <div className="pay-emblem"><Icon name={state.status === 'accepted' ? 'check' : 'info'} size={42} /></div>}
      <h1 ref={title} id="screen-title" tabIndex={-1}>{heading}</h1>
      {state.step === 'review' && <Review key={revision} state={state} {...props} />}
      {state.step === 'edit' && <Edit key={revision} state={state} {...props} />}
      {state.step === 'scan' && <Scan key={revision} state={state} {...props} />}
      {state.step === 'receipt' && <>
        <dl className="pay-ticket">
          {state.data && <>
            <div><dt>{hindi ? 'दुकान' : 'Merchant'}</dt><dd>{state.data.merchant}</dd></div>
            <div><dt>{hindi ? 'उदाहरण राशि' : 'Example amount'}</dt><dd>₹{displayAmount(state.data.paise)}</dd></div>
          </>}
          <div><dt>{hindi ? 'भेजी गई राशि' : 'Money sent'}</dt><dd>₹0</dd></div>
        </dl>
        <p role="status">{hindi ? 'यह सिर्फ अभ्यास था। कोई भुगतान ऐप नहीं खोला गया।' : 'This was a simulation. No payment app opened.'} {zero}</p>
        <button className="pay-button dark" onClick={home}>{hindi ? 'होम' : 'Back home'}<Icon name="home" /></button>
        <button className="pay-button" onClick={() => next('sample')}>{hindi ? 'फिर से करें' : 'Try again'}</button>
      </>}
      {state.step !== 'receipt' && <>
        <button className="pay-button" onClick={() => next('cancel')}>{hindi ? 'रद्द करें' : 'Cancel'}</button>
        {state.step === 'scan' && <button className="pay-button" onClick={() => next('edit')}>{hindi ? 'राशि भरें' : 'Type an amount'}</button>}
      </>}
      <button className="pay-button" onClick={()=>navigate('/checkout')}>{hindi?'भुगतान के विकल्प':'Payment options'}</button>
    </main>
  );
}

function Review({ state: { revision, data }, dispatch, hindi }: Props<'review'>) {
  const { speech } = useProfile();
  const voice = useVoiceState();
  const ticket = useRef(0);
  const mic = useRef<Listener | null>(null);
  const timer = useRef<number>();
  const [status, setStatus] = useState('');
  const amount = displayAmount(data.paise);
  const spoken = amountForSpeech(data.paise, hindi);
  const question = hindi ? 'अभ्यास। शर्मा स्टोर को ' + spoken + ' का भुगतान करें?' : 'Practice. Pay ' + spoken + ' to Sharma Store?';
  const response = hindi ? 'हाँ, पुष्टि करें ' + amount : 'Yes, confirm ₹' + amount;
  const fallback = hindi ? 'इस बार नीचे दिए गए बटन का प्रयोग करें।' : 'Use the sample button or try speaking again.';

  function closeTurn() {
    ticket.current++;
    clearTimeout(timer.current);
    mic.current?.stop();
    mic.current = null;
  }
  // Stop releases a pending speech promise before React cleans up the screen.
  // Invalidate that turn synchronously, including a same-tick URL change.
  useEffect(() => onStopAll(closeTurn), []);
  function act(type: 'scan' | 'edit' | 'touch' | 'expire') {
    closeTurn();
    dispatch({ type: blocked() ? 'interrupt' : type, revision, now: Date.now() });
  }
  async function readback(withMic: boolean, explicit: boolean) {
    closeTurn();
    const id = ticket.current;
    const route = location.hash;
    setStatus('');
    if (blocked() || Date.now() >= data.expires) return act('expire');
    if (speech || explicit) {
      const instruction = withMic ? (hindi ? ' जवाब में कहें, ' : ' Reply with ') + response : '';
      await speak(question + instruction, { interrupt: true, force: explicit });
    }
    if (!withMic || id !== ticket.current || route !== location.hash || blocked() || Date.now() >= data.expires ||
        document.querySelector('dialog[open]')) return;
    if (!canListen() || isSpeaking()) return setStatus(fallback);
    const opened = Date.now();
    setStatus(hindi ? 'सुन रही हूँ। कहें “'+response+'”।' : 'Listening for up to '+TURN_MS/1000+' seconds. Say “'+response+'”.');
    const failed = () => {
      if (ticket.current !== id) return;
      closeTurn();
      setStatus(fallback);
    };
    timer.current = window.setTimeout(failed, TURN_MS);
    mic.current = listen({
      onText(text, final) {
        if (!final || ticket.current !== id || route !== location.hash) return;
        if (isSpeaking() || blocked() || document.querySelector('dialog[open]') ||
            Date.now() - opened >= TURN_MS) return failed();
        const answer = reply(text, data.paise);
        closeTurn();
        if (/^(stop|stop all|रुको)$/i.test(text.trim())) return stopAll();
        if (answer === 'repeat') return void readback(true, true);
        if (answer === 'retry') {
          const help=hindi?'राशि मिलाकर फिर बोलें। बोलें दबाएँ और कहें “'+response+'”।':'Please include the exact amount. Choose Use voice and say “'+response+'”.';
          setStatus(help);
          if(speech && !blocked())void speak(help,{interrupt:true});
          return;
        }
        dispatch({ type: 'voice', revision, now: Date.now(), opened, speaking: isSpeaking(), text });
      },
      onEnd: failed, onError: failed
    });
  }
  useEffect(() => {
    // Only an explicitly active voice session can request a hands-free turn.
    // Otherwise speech input starts from the labelled microphone button.
    void readback(voice.on && speech, false);
    const expiry = window.setTimeout(() => act('expire'), Math.max(0, data.expires - Date.now()));
    return () => {
      closeTurn();
      clearTimeout(expiry);
      if (!feedback.current) stopSpeaking();
    };
  }, [revision]);
  useVoiceActions('', [
    { say: ['use voice', 'speak now'], run: () => void readback(true, true) },
    { say: ['edit amount'], run: () => act('edit') },
    { say: ['scan sample'], run: () => act('scan') }
  ]);
  return <>
    <form id="pay-repeat" hidden onSubmit={e => { e.preventDefault(); void readback(false, true); }} />
    <section className="pay-ticket" aria-label="Practice payment details">
      <div className="pay-topline"><span>{hindi ? 'अभ्यास राशि' : data.origin === 'typed' ? 'Typed example' : 'Sample shop QR'}</span>
        <svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h4v4h-3M14 18v4M21 13v2"/></svg>
      </div>
      <div className="pay-amount">₹{amount}</div>
      <h2>{data.merchant}</h2>
      <p>{hindi ? 'काल्पनिक दुकान' : 'Fictional merchant'}</p>
    </section>
    <section className="pay-prompt">
      <strong><Icon name="sound" /> {hindi ? 'रिरी पूछती है' : 'Riri asks'}</strong>
      <p>“{question}”</p>
    </section>
    <p className="pay-note" role="status">{status || (hindi ? 'यह सिर्फ अभ्यास है। कोई पैसा नहीं भेजा जाएगा।' : 'Try a sample reply or use your voice. No money will be sent.')}</p>
    <button className="pay-button pink" onClick={() => act('touch')}>{hindi ? 'उदाहरण' : 'Try'} “{response}”</button>
    <div className="pay-actions">
      <button onClick={() => void readback(true, true)}><Icon name="mic" size={19} />{hindi ? 'बोलें' : 'Use voice'}</button>
      <button onClick={() => act('edit')}>{hindi ? 'बदलें' : 'Edit amount'}</button>
      <button onClick={() => act('scan')}><Icon name="camera" size={19} />{hindi ? 'स्कैन' : 'Scan QR'}</button>
    </div>
  </>;
}

function Edit({ state, dispatch, hindi }: Props<'edit'>) {
  const { revision } = state;
  const [amount, setAmount] = useState(state.draft);
  const [outcome, setOutcome] = useState<Outcome>(state.outcome);
  return <>
    <form className="pay-ticket" autoComplete="off" onSubmit={e => {
      e.preventDefault();
      dispatch({ type: 'review', now: Date.now(), revision, amount, outcome });
    }}>
      <h2>Sharma Store</h2>
      <p>{hindi ? 'काल्पनिक दुकान' : 'Fictional merchant'}</p>
      {state.invalid && <p role="alert">{state.invalid === 'code'
        ? (hindi ? 'यहाँ केवल अभ्यास का कोड चलेगा। असली क्यूआर के लिए भुगतान के विकल्प चुनें।' : 'Practice accepts the Riri sample QR only. Choose Payment options for a UPI QR. No money moved.')
        : (hindi ? 'सही राशि दर्ज करें।' : 'Enter ₹0.01 to ₹99,999.99 with up to two decimal places.')}</p>}
      <label>{hindi ? 'अभ्यास राशि (₹)' : 'Practice amount (₹)'}
        <input type="text" inputMode="decimal" value={amount} maxLength={9} placeholder="200" onChange={e => setAmount(e.target.value)} />
      </label>
      <label>{hindi ? 'अभ्यास का परिणाम' : 'Simulate a result'}
        <select value={outcome} onChange={e => setOutcome(e.target.value as Outcome)}>
          {OUTCOMES.map(key => <option key={key} value={key}>{hindi ? messages[key][1] : key}</option>)}
        </select>
      </label>
      <button type="submit" className="pay-button dark">{hindi ? 'जाँचें' : 'Review amount'}</button>
    </form>
    <button className="pay-button" onClick={() => dispatch({ type: 'sample', revision, now: Date.now() })}>{hindi ? 'उदाहरण लें' : 'Use ₹200 sample'}</button>
  </>;
}

function Scan({ state: { revision }, dispatch, hindi }: Props<'scan'>) {
  const cam = useCamera('environment');
  const [hint, setHint] = useState('');
  const aiming = hindi ? 'अभ्यास कोड को कैमरे के सामने स्थिर रखें।' : 'Centre the Riri sample code, hold still, and move back slowly.';
  useEffect(() => {
    void speak(aiming, { interrupt: true });
    void cam.start();
    const timeout = window.setTimeout(() => {
      cam.stop();
      setHint(hindi ? 'समय समाप्त। उदाहरण लें।' : 'Scan timed out. Use the sample or try again.');
    }, 25000);
    return () => window.clearTimeout(timeout);
  }, []);
  useFrameLoop(cam.running, cam.videoRef, 3, v => {
    if (blocked()) return;
    const frame = grabFrame(v, 720);
    const pixels = frame.getContext('2d')!.getImageData(0, 0, frame.width, frame.height);
    const found = jsQR(pixels.data, pixels.width, pixels.height);
    if (found) {
      cam.stop();
      // Never put a real merchant payload, address or arbitrary QR text in React state.
      const code = /^RIRI:DEMO:SHARMA(?::200)?$/.test(found.data) ? found.data : '';
      dispatch({ type: 'found', revision, code, now: Date.now() });
    }
  });
  return <>
    <div className="pay-camera">
      <video ref={cam.videoRef} muted playsInline aria-hidden />
      <div className="qr-frame" aria-hidden />
    </div>
    <p role="status">{cam.error || hint || aiming}</p>
    {(cam.error||hint)&&<button className="pay-button" onClick={()=>dispatch({type:'scan',revision,now:Date.now()})}>{hindi?'फिर स्कैन करें':'Retry scan'}</button>}
    <button className="pay-button pink" onClick={() => dispatch({ type: 'sample', revision, now: Date.now() })}>{hindi ? 'उदाहरण लें' : 'Use ₹200 sample'}</button>
  </>;
}
