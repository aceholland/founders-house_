import { useEffect, useMemo, useRef, useState } from 'react';
import { announce, feedback, onStopAll, Priority, repeatLast, stopAll } from '../../core/feedback';
import { navigate, useRoute } from '../../core/nav';
import { aidFor, useProfile } from '../../core/profile';
import { useVoiceActions } from '../../core/voice';
import { Icon } from '../../ui/Icon';
import { Masthead } from '../../ui/Brand';
import { useCopy } from '../../core/i18n';
import { extractVisit, sampleReports, sampleSlip, visitRoute } from './visit';
import './trip.css';

const visit = extractVisit(sampleSlip);
type Stage = 'read' | 'route' | 'warn' | 'talk' | 'caption' | 'phrase' | 'show';
const previous: Record<Stage, Stage | null> = {
  read: null, route: 'read', warn: 'route', talk: 'route', caption: 'talk', phrase: 'talk', show: 'phrase'
};
const titles = {
  read: 'Your visit', route: visit.place, warn: 'Practice alert', talk: 'Someone called.',
  caption: 'At reception', phrase: 'Your reply', show: 'My reply'
};
const labels = { read: 'Read a slip', route: 'Routes & hazards', warn: 'Practice alert', talk: 'At reception', caption: 'Sample caption', phrase: 'Write a reply', show: 'Show a reply' };
const hiTitles: Record<Stage,string> = { read: 'आपकी मुलाकात', route: 'लोटस क्लिनिक', warn: 'अभ्यास चेतावनी', talk: 'किसी ने बुलाया।', caption: 'रिसेप्शन पर', phrase: 'आपका जवाब', show: 'मेरा जवाब' };
const hiLabels: Record<Stage,string> = { read: 'पर्ची पढ़ें', route: 'रास्ते और बाधाएँ', warn: 'अभ्यास चेतावनी', talk: 'रिसेप्शन पर', caption: 'कैप्शन का उदाहरण', phrase: 'जवाब लिखें', show: 'जवाब दिखाएँ' };

function ClinicMap() {
  return <svg className="visit-map" aria-hidden="true" viewBox="0 0 320 145">
    <rect width="320" height="145" fill="#c5d396"/>
    <path d="M-12 56h353M114-20v200M252-12v200M0 115h240" fill="none" stroke="#fdf9f0" strokeWidth="21"/>
    <rect x="161" y="-6" width="67" height="44" rx="8" fill="#a4c9ee" stroke="#1c191b" strokeWidth="2"/>
    <rect x="188" y="4" width="12" height="24" rx="2" fill="#fff"/><rect x="182" y="10" width="24" height="12" rx="2" fill="#fff"/>
    <path d="M26 115h207Q252 115 252 97V31" fill="none" stroke="#1c191b" strokeWidth="5" strokeLinecap="round"/>
    <path d="M114 115V55h72" stroke="#715a59" fill="none" strokeWidth="4" strokeDasharray="5 6"/>
    <path d="M179 48l14 14m0-14-14 14" stroke="#ad2135" strokeLinecap="round" strokeWidth="5"/>
    <circle cx="26" cy="115" r="9" fill="#f8b8d7" stroke="#1c191b" strokeWidth="4"/>
    <path d="M239 23a13 13 0 1 1 26 0q0 7-13 22-13-14-13-22" fill="#1c191b"/><circle cx="252" cy="23" r="5" fill="#fff8e7"/>
  </svg>;
}

export function TripScreen() {
  const p = useProfile();
  const t = useCopy();
  const phrases = [t('I have an appointment','मेरा अपॉइंटमेंट है'), t('Please write it down','कृपया इसे लिख दें'), t('Where is the registration desk?','पंजीकरण काउंटर कहाँ है?'), t('I need an interpreter','मुझे एक दुभाषिया चाहिए'), t('Please show me on paper','कृपया मुझे कागज़ पर दिखाएँ')];
  const { params } = useRoute();
  const requested = params.get('stage');
  const [stage, setStage] = useState<Stage>(requested === 'route' || requested === 'talk' ? requested : 'read');
  const [include, setInclude] = useState(true);
  const [reply, setReply] = useState(phrases[0]);
  const title = useRef<HTMLHeadingElement>(null);
  const reports = useMemo(() => sampleReports(), []);
  const route = visitRoute(aidFor(p), include ? reports : [], p.widthCm);
  const name = p.wakeName.trim() || t('Asha','आशा');
  const directions = !route ? t('No route for this width. Check with reception.', 'इस चौड़ाई के लिए कोई रास्ता नहीं मिला। रिसेप्शन पर पूछें।')
    : route.detour ? t(`Main entrance. Side entrance adds ${route.extra} m. Width unverified.`, `मुख्य द्वार पर। बगल का रास्ता ${route.extra} मीटर लंबा है। चौड़ाई की पुष्टि नहीं हुई है।`)
    : t('No current report. Check the entrance and width with reception.', 'कोई हाल की रिपोर्ट नहीं है। रिसेप्शन पर प्रवेश और चौड़ाई की पुष्टि करें।');
  const caption = t(`${name}, please come to the registration desk.`, `${name}, कृपया पंजीकरण काउंटर पर आएँ।`);
  const stopped = useRef(false);
  const forward = (to: Stage) => {
    if (to === 'talk') setReply(phrases[0]);
    setStage(to);
  };
  const back = () => { const to = previous[stage]; if (to) forward(to); else navigate('/'); };
  const checkout = () => { setReply(''); navigate('/pay'); };
  const readSlip = () => announce(t(`Sample appointment. ${visit.place}, ${visit.day} at ${visit.time}. Confirm to plan a step-free route.`,'अपॉइंटमेंट का उदाहरण। लोटस क्लिनिक, मंगलवार सुबह साढ़े दस बजे। बिना सीढ़ियों वाला रास्ता खोजने के लिए पुष्टि करें।'));

  useEffect(() => onStopAll(() => {
    stopped.current = true;
    setReply(''); setStage('read'); feedback.clear('visit');
  }), []);
  useEffect(() => {
    title.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
    if (stage === 'read' && stopped.current) return;
    stopped.current = false;
    if (stage === 'warn') {
      feedback.replace('visit', [{ key: 'practice-drop', priority: Priority.DANGER, risk: 100,
        message: t('STOP, possible step down. Sample camera warning. Travel prompts paused.', 'रुकिए। आगे नीचे उतरने की सीढ़ी हो सकती है। अभ्यास चेतावनी। रास्ते के निर्देश रुके हैं।'), haptic: 'stop' }]);
      return () => feedback.clear('visit');
    }
    if (stage === 'talk') announce(t(`Practice name alert. ${name}. Check at reception.`, `अभ्यास अलर्ट। ${name}। रिसेप्शन पर पूछें।`), { haptic: 'name' });
    if (stage === 'read') readSlip();
  }, [stage]);
  useEffect(() => {
    if (stage === 'route') announce(t(`Practice map. ${route?.detour ? 'Kerb reported at the ' : ''}${directions}`,
      `अभ्यास नक्शा। ${route?.detour ? 'फुटपाथ की बाधा की रिपोर्ट है। ' : ''}${directions}`), { haptic: route?.detour ? 'distant' : 'action' });
  }, [stage, directions, route?.detour]);

  useVoiceActions('Clinic visit', [
    { say: ['read slip', 'read the slip', 'read my slip', 'read clinic slip', 'read the clinic slip', 'पर्ची पढ़ें'], run: readSlip },
    { say: ['read my own slip'], run: () => navigate('/read') },
    { say: ['previous step'], run: back },
    { say: ['confirm and find a route', 'confirm route'], run: () => { if (stage === 'read') forward('route'); } },
    { say: ['at reception', 'arrived at reception'], run: () => { if (stage === 'route') forward('talk'); } },
    { say: ['try an urgent warning'], run: () => { if (stage === 'route') forward('warn'); } },
    { say: ['show sample caption'], run: () => { if (stage === 'talk') forward('caption'); } },
    { say: ['show my reply'], run: () => { if (stage === 'talk' || stage === 'caption') forward('phrase'); } }
  ]);
  const action = (text: string, run: () => void, kind = 'primary', icon = 'arrow') => (
    <button className={`visit-action visit-${kind}`} onClick={run}>{text}<Icon name={icon} size={21}/></button>
  );
  return <main className="screen visit" aria-labelledby="screen-title">
    <Masthead/>
    <button className="visit-back" onClick={back} aria-label={t(`Back from ${labels[stage]}`,`${hiLabels[stage]} से वापस`)}><span><Icon name="back"/></span>{t(labels[stage],hiLabels[stage])}</button>
    <h1 id="screen-title" tabIndex={-1} ref={title}>{t(titles[stage],hiTitles[stage])}</h1>
    {stage === 'read' && <>
      <div className="visit-card visit-yellow">
        <strong><Icon name="book"/>{t('Sample appointment','अपॉइंटमेंट का उदाहरण')}</strong><p>{t('Check the details from the printed slip.','छपी पर्ची का विवरण जाँचें।')}</p>
      </div>
      <div className="visit-card">
        <small>{t('Place on the slip','पर्ची पर लिखा स्थान')}</small><h2>{t(visit.place,hiTitles.route)}</h2>
        <dl>{[[t('Time','समय'), t(visit.time,'सुबह 10:30')], [t('Day','दिन'), t(visit.day,'मंगलवार')], [t('Access','रास्ता'), t('Step-free','बिना सीढ़ियाँ')]].map(([k,v]) =>
          <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      </div>
      {action(t('Confirm & find a route','पुष्टि करें और रास्ता खोजें'), () => forward('route'))}
      {action(t('Read my own slip','मेरी पर्ची पढ़ें'), () => navigate('/read'), 'light', 'book')}
    </>}
    {stage === 'route' && <>
      {route?.detour ? <ClinicMap/> : <div className="visit-card"><h2>{t('Route needs checking','रास्ता जाँचें')}</h2><p>{t('Neither entrance has been verified.','दोनों प्रवेश द्वार अपुष्ट हैं।')}</p></div>}
      <div className={`visit-card visit-warning ${route?.detour ? 'visit-yellow' : 'visit-blue'}`} role="status">
        <Icon name="alert" size={26}/><div><strong>{route?.detour ? t('Kerb reported','फुटपाथ पर बाधा की रिपोर्ट') : t('Entrance unknown','द्वार की जानकारी नहीं')}</strong><p>{directions}</p></div>
      </div>
      <div><small>{t('Sample map','अभ्यास नक्शा')}{route ? ` · ${route.metres} ${t('m','मीटर')}` : ''}</small>
        <button className="visit-toggle" role="switch" aria-checked={include} onClick={() => setInclude(v => !v)}>{t('Include local report','स्थानीय रिपोर्ट शामिल करें')}<i/></button>
      </div>
      {action(t('I’m at reception','मैं रिसेप्शन पर हूँ'), () => forward('talk'))}
      {action(t('Try an urgent warning','चेतावनी का अभ्यास करें'), () => forward('warn'), 'light', 'alert')}
      <details><summary>{t('Route details','रास्ते का विवरण')}</summary><p>{t('Practice only. The map is fictional.','केवल अभ्यास। नक्शा काल्पनिक है।')} {route?.detour
        ? t('Two sample reports indicate a kerb at the main door. Continue straight past the junction and turn left towards the side entrance.','मुख्य द्वार पर बाधा की दो रिपोर्ट हैं। चौराहे से सीधे आगे जाकर बगल के द्वार की ओर बाएँ मुड़ें।')
        : t('Check with the clinic before going further.','आगे जाने से पहले क्लिनिक से पूछें।')}</p></details>
    </>}
    {stage === 'warn' && <>
      <div className="visit-card visit-danger" role="alert">
        <Icon name="alert" size={44}/><h2>{t('STOP','रुकिए')}</h2><strong>{t('Possible step down.','आगे नीचे उतरने की सीढ़ी हो सकती है।')}</strong>
        <p>{t('Sample camera alert. Travel prompts are paused.','कैमरे की अभ्यास चेतावनी। रास्ते के निर्देश रुके हैं।')}</p>
      </div>
      <p>{t('Check your surroundings. Stop all ends the session.','आसपास जाँचें। सत्र समाप्त करने के लिए सब बंद करें।')}</p>
      {action(t('Return to route review','रास्ता फिर देखें'), back, 'primary', 'route')}
      {action(t('Repeat','दोहराएँ'), repeatLast, 'light', 'repeat')}
      {action(t('Stop all','सब बंद करें'), () => { stopAll(); navigate('/stopped'); }, 'rose', 'stop')}
    </>}
    {stage === 'talk' && <>
      <div className="visit-card"><small>{t('Name alert · Example','नाम का अलर्ट · उदाहरण')}</small><h2>{name}</h2><p>{t('Check in with the person who called you.','जिसने बुलाया है उससे बात करें।')}</p></div>
      {action(t('Show sample caption','कैप्शन का उदाहरण दिखाएँ'), () => forward('caption'), 'primary', 'chat')}
      {action(t('Show my reply','मेरा जवाब दिखाएँ'), () => forward('phrase'), 'rose', 'chat')}
      {action(t('Next stop · Shop','अगला पड़ाव · दुकान'), checkout, 'yellow', 'card')}
      {action(t('Open conversation','बातचीत खोलें'), () => navigate('/talk'), 'light', 'ear')}
    </>}
    {stage === 'caption' && <>
      <div className="visit-card visit-blue"><small>{t('Reception · Example','रिसेप्शन · उदाहरण')}</small><h2>{caption}</h2></div>
      {action(t('Show my reply','मेरा जवाब दिखाएँ'), () => forward('phrase'))}
      {action(t('Dismiss caption','कैप्शन हटाएँ'), back, 'light', 'x')}
    </>}
    {stage === 'phrase' && <>
      <label htmlFor="visit-reply">{t('Choose a phrase or write your own. Only this reply will be shown.','वाक्य चुनें या लिखें। केवल यही जवाब दिखाया जाएगा।')}</label>
      <textarea id="visit-reply" rows={2} maxLength={240} value={reply} onChange={e => setReply(e.target.value)} />
      <button className="visit-action visit-primary" disabled={!reply.trim()} onClick={() => forward('show')}>{t('Show without speaking','बिना बोले दिखाएँ')}<Icon name="eye"/></button>
      <div className="visit-choices">{phrases.map(phrase =>
        <button key={phrase} aria-pressed={reply === phrase} onClick={() => setReply(phrase)}>{phrase}</button>)}</div>
      {action(t('Discard reply','जवाब हटाएँ'), () => forward('talk'), 'light', 'trash')}
    </>}
    {stage === 'show' && <>
      <div className="visit-card visit-yellow"><h2>{reply}</h2></div>
      {action(t('Hide & discard','छिपाएँ और हटाएँ'), () => forward('talk'), 'primary', 'x')}
      {action(t('Next stop · Shop','अगला पड़ाव · दुकान'), checkout, 'light', 'card')}
    </>}
  </main>;
}
