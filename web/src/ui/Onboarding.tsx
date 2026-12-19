import { useEffect, useRef, useState } from 'react';
import { defaultsForNeeds, Need, updateProfile, useProfile } from '../core/profile';
import { listen, Listener, speak } from '../core/speech';
import { Icon } from './Icon';
import { Field, Segmented } from './kit';

const NEEDS: { id: Need; title: string; text: string; icon: string; tone: string }[] = [
  { id: 'vision', title: 'Seeing', text: 'Voice control and reading aloud', icon: 'eye', tone: 'visual' },
  { id: 'hearing', title: 'Hearing', text: 'Captions, signs and vibration', icon: 'ear', tone: 'hearing' },
  { id: 'mobility', title: 'Moving', text: 'Head gestures and route help', icon: 'wheel', tone: 'movement' }
];

const INTRO = 'Welcome to Guide. You can set it up by voice. Say seeing, hearing, or moving, for each kind of help you need. Then say continue.';

export function Onboarding() {
  const p = useProfile();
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
  const [notice, setNotice] = useState('');
  const generation = useRef(0);

  // Set up by voice: works without seeing the screen.
  const voiceSetup = () => {
    const token = ++generation.current;
    if (voiceOn) { rec.current?.stop(); rec.current = null; setVoiceOn(false); setNotice(''); return; }
    setVoiceOn(true);
    setNotice('Preparing voice setup…');
    rec.current = listen({
      background: true,
      onStatus: message => { setNotice(message); if (message === 'Listening') void speak(INTRO, { interrupt: true, force: true }); },
      continuous: true,
      onText: (t, final) => {
        if (!final || token !== generation.current) return;
        const w = t.toLowerCase();
        const pick = (n: Need, label: string) => { if (!needsRef.current.includes(n)) { needsRef.current = [...needsRef.current, n]; setNeeds(needsRef.current); speak(`${label} selected.`, { force: true, interrupt: true }); } };
        if (/see|seeing|blind|vision|देख/.test(w)) pick('vision', 'Seeing');
        if (/hear|hearing|deaf|सुन/.test(w)) pick('hearing', 'Hearing');
        if (/mov|wheel|walk|चल/.test(w)) pick('mobility', 'Moving');
        if (/hindi|हिंदी/.test(w)) updateProfile({ language: 'hi-IN' });
        if (/continue|next|done|start|finish|skip|आगे/.test(w)) {
          if (stepRef.current === 0) { setStep(1); speak('Guide may miss hazards. Keep using your mobility aid. Say continue to start using Guide.', { force: true, interrupt: true }); }
          else { rec.current?.stop(); rec.current = null; finish(); }
        }
      },
      onError: (m) => { setVoiceOn(false); setNotice(m); rec.current = null; },
      onEnd: () => { setVoiceOn(false); setNotice(''); }
    });
  };
  useEffect(() => () => { generation.current++; rec.current?.stop(); rec.current = null; }, []);

  const finish = () => {
    generation.current++; rec.current?.stop(); rec.current = null;
    updateProfile({ ...defaultsForNeeds(needsRef.current), wakeName: name.trim(), contactName: contactName.trim(), contactPhone: contactPhone.trim(), onboarded: true });
    if (!needsRef.current.includes('hearing')) void speak('Guide is ready. Say help for commands, or use the Stop button at the bottom centre.', { interrupt: true });
  };

  return (
    <main className="screen onboarding" aria-labelledby="ob-title">
      {step === 0 ? (
        <>
          <div className="ob-hero">
            <div className="ob-mark" aria-hidden><Icon name="target" size={34} /></div>
            <h1 id="ob-title" tabIndex={-1}>How can Guide help?</h1>
            <p className="muted">Choose one or more. Select Seeing and Hearing together for touch and Braille.</p>
            <button className="link-btn" onClick={voiceSetup}><Icon name="mic" size={18} /> {voiceOn ? 'Stop voice setup' : 'Set up by voice'}</button>
            {notice && <p role="status">{notice}</p>}
          </div>
          <div className="need-list" role="group" aria-label="Assistance needs">
            {NEEDS.map((n) => (
              <button key={n.id} className={`need tone-${n.tone} ${needs.includes(n.id) ? 'on' : ''}`} aria-pressed={needs.includes(n.id)} onClick={() => toggle(n.id)}>
                <span className="need-icon"><Icon name={n.icon} size={28} /></span>
                <span className="need-text"><strong>{n.title}</strong><span>{n.text}</span></span>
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
            <button className="btn btn-primary btn-big" onClick={() => setStep(1)}>Continue</button>
          </div>
        </>
      ) : (
        <>
          <div className="ob-hero">
            <h1 id="ob-title" tabIndex={-1}>Finish setup</h1>
            <p className="muted">Guide may miss hazards. Keep using your cane, guide dog or other mobility aid.</p>
          </div>
          {!needs.includes('hearing') && (needs.includes('vision') || needs.includes('mobility')) && <p>Voice control will request microphone access. Tap Stop to turn it off.</p>}
          {voiceOn && <button className="link-btn" onClick={voiceSetup}>Stop voice setup</button>}
          <details className="directory"><summary>Optional name and trusted contact</summary>
          <div className="card stack">
            <Field label="Your name, so Guide can alert you when someone calls it" value={name} onChange={setName} placeholder="e.g. Asha" />
          </div>
          <div className="card stack">
            <p className="row-label">Trusted contact for help</p>
            <p className="muted small">One tap reaches them for anything medical, financial or urgent.</p>
            <Field label="Name" value={contactName} onChange={setContactName} placeholder="e.g. Ravi" />
            <Field label="Phone" value={contactPhone} onChange={setContactPhone} type="tel" inputMode="tel" placeholder="+91…" />
          </div>
          </details>
          <div className="ob-actions">
            <button className="btn btn-ghost" onClick={() => setStep(0)}>Back</button>
            <button className="btn btn-primary btn-big" onClick={finish}>Start using Guide</button>
          </div>
        </>
      )}
    </main>
  );
}
