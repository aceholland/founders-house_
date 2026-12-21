import { useEffect, useRef, useState } from 'react';
import { defaultsForNeeds, Need, updateProfile, useProfile } from '../core/profile';
import { canListen, listen, Listener, speak } from '../core/speech';
import { navigate } from '../core/nav';
import { onStopAll } from '../core/feedback';
import { useCopy } from '../core/i18n';
import { Masthead } from './Brand';
import { Icon } from './Icon';
import { Field, Segmented } from './kit';

const NEEDS: { id: Need; title: string; text: string; icon: string; tone: string }[] = [
  { id: 'vision', title: 'Seeing', text: 'Spoken warnings, reading, describing what is around', icon: 'eye', tone: 'visual' },
  { id: 'hearing', title: 'Hearing', text: 'Sound alerts with vibration, captions, sign language', icon: 'ear', tone: 'hearing' },
  { id: 'mobility', title: 'Moving', text: 'Hands-free control, accessible routes, hazard map', icon: 'wheel', tone: 'movement' }
];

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
  const details = useRef({ name, contactName, contactPhone });
  details.current = { name, contactName, contactPhone };

  // Set up by voice: works without seeing the screen.
  const generation = useRef(0);
  const [error, setError] = useState('');
  const stop = () => {
    generation.current++;
    rec.current?.stop(); rec.current = null; setVoiceOn(false);
  };
  const voiceSetup = () => {
    if (voiceOn) {stop();return;}
    const token = ++generation.current;
    if (rec.current) return;
    setVoiceOn(true);
    void speak(INTRO, { interrupt: true, force: true }).then(() => {
      if (token !== generation.current) return;
      rec.current = listen({
        continuous: true,
        onText: (t, final) => {
          if (!final || generation.current !== token) return;
          if (/stop|cancel|रुको/i.test(t)) { stop(); return; }
          const w = t.toLowerCase();
          const pick = (n: Need, label: string) => { if (!needsRef.current.includes(n)) { toggle(n); speak(`${label} selected.`, { force: true, interrupt: true }); } };
          if (/see|seeing|blind|vision|देख/.test(w)) pick('vision', 'Seeing');
          if (/hear|hearing|deaf|सुन/.test(w)) pick('hearing', 'Hearing');
          if (/mov|wheel|walk|चल/.test(w)) pick('mobility', 'Moving');
          if (/hindi|हिंदी/.test(w)) updateProfile({ language: 'hi-IN' });
          if (/continue|next|done|start|finish|skip|आगे/.test(w)) {
            if (stepRef.current === 0) { setStep(1); speak('Optional details. Say continue to start using Riri.', { force: true, interrupt: true }); }
            else { rec.current?.stop(); rec.current = null; finish(); }
          }
        },
        onError: (message) => {setError(message); stop();},
        onEnd: () => { if (token === generation.current) { rec.current = null; setVoiceOn(false); } }
      });
    });
  };
  useEffect(() => {
    const off = onStopAll(stop);
    return () => { off(); stop(); };
  }, []);

  const finish = () => {
    stop();
    const info = details.current;
    updateProfile({ ...defaultsForNeeds(needsRef.current), wakeName: info.name.trim(), contactName: info.contactName.trim(), contactPhone: info.contactPhone.trim(), onboarded: true });
    navigate('/');
  };

  return (
    <main className="screen onboarding" aria-labelledby="screen-title">
      <Masthead/>
      {error && <p role="status">{error}</p>}
      {step === 0 ? (
        <>
          <div className="ob-hero">
            <h1 className="setup-heading" id="screen-title" tabIndex={-1}>{t('Make Riri yours.', 'अपनी रिरी बनाएँ।')}</h1>
            <p className="muted">{t('Choose any combination. Sensors stay off until you start them.', 'एक या अधिक विकल्प चुनें। सेंसर अपने आप चालू नहीं होंगे।')}</p>
            {canListen() && <button className="link-btn" onClick={voiceSetup}><Icon name="mic" size={18} /> {voiceOn ? 'Stop listening' : 'Set up by voice'}</button>}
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
            <button className="btn btn-primary btn-big" onClick={() => setStep(1)}>{t('Continue','आगे')}</button>
          </div>
        </>
      ) : (
        <>
          <div className="ob-hero">
            <h1 className="setup-heading" id="screen-title" tabIndex={-1}>Optional details</h1>
            <p className="muted">Both stay on this phone. Skip if you like.</p>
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
          <div className="ob-actions">
            <button className="btn btn-ghost" onClick={() => setStep(0)}>Back</button>
            <button className="btn btn-primary btn-big" onClick={finish}>{t("Save and start","शुरू करें")}</button>
          </div>
        </>
      )}
    </main>
  );
}
