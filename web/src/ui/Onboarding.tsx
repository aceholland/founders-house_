import { useEffect, useRef, useState } from 'react';
import { defaultsForNeeds, Need, updateProfile, useProfile } from '../core/profile';
import { canListen, isSpeaking, listen, Listener, speak } from '../core/speech';
import { detailVoiceActions, matchAction, useVoiceActions, useVoiceState, type VoiceAction } from '../core/voice';
import { parseCommand, type DetailKey } from '../core/router';
import { navigate } from '../core/nav';
import { onStopAll } from '../core/feedback';
import { useCopy } from '../core/i18n';
import { Masthead } from './Brand';
import { Icon } from './Icon';
import { Field, Segmented, Toggle } from './kit';

const NEEDS: { id: Need; title: string; text: string; icon: string; tone: string }[] = [
  { id: 'vision', title: 'Seeing', text: 'Spoken warnings, reading, describing what is around', icon: 'eye', tone: 'visual' },
  { id: 'hearing', title: 'Hearing', text: 'Sound alerts with vibration, captions, sign language', icon: 'ear', tone: 'hearing' },
  { id: 'mobility', title: 'Moving', text: 'Hands-free control, accessible routes, hazard map', icon: 'wheel', tone: 'movement' }
];

const DETAILS = 'Optional details. Say my name is, then your name. You can also say contact name or contact number. Say keep listening to use voice control after setup, or just say finish.';
const INTRO = 'Welcome to Riri. You can set it up by voice. Say seeing, hearing, or moving, for each kind of help you need. Then say continue.';

export function Onboarding() {
  const p = useProfile();
  const t = useCopy();
  const [step, setStep] = useState(0);
  const [needs, setNeeds] = useState<Need[]>(p.needs);
  const [name, setName] = useState(p.wakeName);
  const [contactName, setContactName] = useState(p.contactName);
  const [contactPhone, setContactPhone] = useState(p.contactPhone);

  const toggle = (n: Need) => setNeeds((cur) => (cur.includes(n) ? cur.filter((x) => x !== n) : [...cur, n]));
  const needsRef = useRef(needs);
  needsRef.current = needs;
  const stepRef = useRef(step);
  stepRef.current = step;
  const rec = useRef<Listener | null>(null);
  const [voiceOn, setVoiceOn] = useState(false);
  const voice = useVoiceState();
  const [keepListening, setKeepListening] = useState(p.voiceControl && voice.on);
  const details = useRef({ wakeName:name, contactName, contactPhone, keepListening });
  details.current = { wakeName:name, contactName, contactPhone, keepListening };

  const generation = useRef(0);
  const [error, setError] = useState('');
  const stop = () => {
    generation.current++;
    rec.current?.stop(); rec.current = null; setVoiceOn(false);
  };
  const finish = () => {
    stop();
    const info = details.current;
    updateProfile({ ...defaultsForNeeds(needsRef.current), wakeName: info.wakeName.trim(),
      contactName: info.contactName.trim(), contactPhone: info.contactPhone.trim(),
      voiceControl: info.keepListening, onboarded: true });
    navigate('/');
  };
  const prompt = (message: string) => {
    void speak(message, { force: true, interrupt: true });
  };
  const pick = (id: Need) => {
    if (!needsRef.current.includes(id)) {
      needsRef.current = [...needsRef.current, id];
      setNeeds(needsRef.current);
    }
    prompt(NEEDS.find(n => n.id === id)!.title + ' selected. Say continue or choose another.');
  };
  const changeDetail = (key: DetailKey, value: string) => {
    details.current[key] = value;
    ({wakeName:setName, contactName:setContactName, contactPhone:setContactPhone})[key](value);
  };
  const optIn = (enabled: boolean) => {
    details.current.keepListening = enabled;
    setKeepListening(enabled);
  };
  const next = () => {
    if (!stepRef.current) {
      stepRef.current = 1;
      setStep(1);
      if (!voice.on) prompt(DETAILS);
    } else finish();
  };

  // Local setup dictation and an already active voice session share one vocabulary.
  const access: VoiceAction[] = [
    { say:['seeing','see','blind','vision','i am blind','देखना','देख'], run:()=>pick('vision') },
    { say:['hearing','deaf','hear','सुनना','सुन'], run:()=>pick('hearing') },
    { say:['moving','mobility','wheelchair','walking','चलना','चल'], run:()=>pick('mobility') }
  ];
  const detailActions = detailVoiceActions(changeDetail, prompt);
  const actions: VoiceAction[] = [
    ...(step === 0 ? [...access, ...detailActions] : [...detailActions, ...access]),
    { say:['continue','next','done','start','finish','save and start','skip','आगे','शुरू करें'], run:next },
    { say:['keep listening','voice control on','turn on voice control','enable voice control','सुनते रहो'], run:()=>{
      optIn(true); prompt('Voice control will stay on until you stop it. Say finish to save.');
    } },
    { say:['voice control off','turn off voice control','setup only'], run:()=>{
      optIn(false); prompt('Listening will end when you finish.');
    } },
    { say:['hindi','हिंदी'], run:()=>updateProfile({language:'hi-IN'}) },
    { say:['english','अंग्रेजी'], run:()=>updateProfile({language:'en-IN'}) }
  ];
  const latest = useRef(actions);
  latest.current = actions;
  useVoiceActions(step ? DETAILS : INTRO, actions);
  const voiceSetup = () => {
    if (voiceOn) { stop(); return; }
    if (rec.current || voice.on) return;
    const token = ++generation.current;
    setVoiceOn(true); setError('');
    rec.current = listen({
      continuous: true,
      onText: (text, final) => {
        if (!final || generation.current !== token || isSpeaking()) return;
        if (parseCommand(text).kind === 'stop') { stop(); return; }
        const hit = matchAction(text, latest.current);
        if (hit && (!hit.rest || hit.action.acceptsRest)) hit.action.run(hit.rest);
        else prompt(stepRef.current ? DETAILS : INTRO);
      },
      onError: message => { setError(message); stop(); prompt(message); },
      onEnd: () => { if (token === generation.current) { rec.current = null; setVoiceOn(false); } }
    });
    if (rec.current) prompt(stepRef.current ? DETAILS : INTRO);
  };
  useEffect(() => {
    const off = onStopAll(() => { stop(); optIn(false); });
    return () => { off(); stop(); };
  }, []);

  return (
    <main className="screen onboarding" aria-labelledby="screen-title">
      <Masthead/>
      {error && <p role="status">{error}</p>}
      {canListen() && !voice.on && <div>
        <button className="link-btn" onClick={voiceSetup} aria-describedby="setup-voice">
          <Icon name="mic" size={18}/>{voiceOn ? 'Stop listening' : 'Set up by voice'}
        </button>
        <p id="setup-voice" className="muted small">Recognition may use an online service. Say “stop all” to end.</p>
      </div>}
      {step === 0 ? (
        <>
          <div className="ob-hero">
            <h1 className="setup-heading" id="screen-title" tabIndex={-1}>{t('Make Riri yours.', 'अपनी रिरी बनाएँ।')}</h1>
            <p className="muted">{t('Choose any combination. Sensors stay off until you start them.', 'एक या अधिक विकल्प चुनें। सेंसर अपने आप चालू नहीं होंगे।')}</p>
          </div>
          <div className="need-list" role="group" aria-label="Assistance needs">
            {NEEDS.map((n) => (
              <button key={n.id} className={`need tone-${n.tone} ${needs.includes(n.id) ? 'on' : ''}`} aria-pressed={needs.includes(n.id)} onClick={() => toggle(n.id)}>
                <span className="need-icon"><Icon name={n.icon} size={28} /></span>
                <span className="need-text"><strong>{t(n.title, n.id==='vision'?'देखना':n.id==='hearing'?'सुनना':'चलना')}</strong>
                  <span>{t(n.text, n.id==='vision'?'आवाज़ से चेतावनी, पढ़ना और विवरण':n.id==='hearing'?'कंपन, कैप्शन और सांकेतिक भाषा':'हाथों के बिना नियंत्रण और सुलभ रास्ते')}</span></span>
                <span className="need-check">{needs.includes(n.id) && <Icon name="check" size={20} />}</span>
              </button>
            ))}
          </div>
          <div className="row-wrap">
            <span className="muted">Language</span>
            <Segmented label="Language" value={p.language} onChange={(v) => updateProfile({ language: v })}
              options={[{ value: 'en-IN', label: 'English' }, { value: 'hi-IN', label: 'हिन्दी' }]} />
          </div>
          <div className="ob-actions">
            <button className="btn btn-ghost" onClick={() => {stop(); updateProfile({onboarded:true}); navigate('/');}}>{t('Skip','छोड़ें')}</button>
            <button className="btn btn-primary btn-big" onClick={() => voiceOn || voice.on ? next() : setStep(1)}>{t('Continue','आगे')}</button>
          </div>
        </>
      ) : (
        <>
          <div className="ob-hero">
            <h1 className="setup-heading" id="screen-title" tabIndex={-1}>Optional details</h1>
            <p className="muted">Your preferences are saved on this device. Skip if you like.</p>
            <p className="muted small">Riri asks before using a camera, microphone or location. Speech recognition may use an online service.</p>
          </div>
          <div className="card stack">
            <Field label="Your name, so Riri can alert you when someone calls it" value={name} onChange={setName} placeholder="e.g. Asha" />
          </div>
          <div className="card stack">
            <p className="row-label">Trusted contact for help</p>
            <p className="muted small">Help prepares a private draft. This prototype cannot call or send it.</p>
            <Field label="Name" value={contactName} onChange={setContactName} placeholder="e.g. Ravi" />
            <Field label="Phone" value={contactPhone} onChange={setContactPhone} type="tel" inputMode="tel" placeholder="+91…" />
          </div>
          {canListen() && <Toggle label="Keep listening after setup" hint="Say “keep listening” to use voice control this session. Say “stop all” to finish listening." checked={keepListening} onChange={optIn} />}
          <div className="ob-actions">
            <button className="btn btn-ghost" onClick={() => setStep(0)}>Back</button>
            <button className="btn btn-primary btn-big" onClick={finish}>{t("Save and start","शुरू करें")}</button>
          </div>
        </>
      )}
    </main>
  );
}
