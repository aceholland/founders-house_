import { lazy, Suspense, useEffect, useState } from 'react';
import { useRoute } from './core/nav';
import { useProfile } from './core/profile';
import { Home, ToolsScreen, StoppedScreen } from './ui/Home';
import { onStopAll, Priority, useCaption } from './core/feedback';
import { clearContactDraft } from './core/contact';
import { updateProfile } from './core/profile';
import { Onboarding } from './ui/Onboarding';
import { Settings } from './ui/Settings';
import { HowTo } from './ui/HowTo';
import { AlertLayer, AskSheet, BottomBar, HeadPointer, HelpSheet, VoiceIndicator } from './ui/Shell';
import { startVoiceControl, stopVoiceControl } from './core/voice';
import { installShakeSos } from './core/shake';
import { ReminderCaption } from './modules/checkin/ReminderCaption';
import { JourneyProgress } from './modules/companion/Progress';
import { dropRequest, resetSession } from './modules/companion/session';
import './modules/companion/five.css';
import { Capacitor, registerPlugin } from '@capacitor/core';

// Screen and head assistance may continue in another app. Only a visible
// Stop action should stop those separately consented foreground services.
const externalSessions = ['RiriScreen','RiriCaption','RiriControl'].filter(name=>Capacitor.isPluginAvailable(name))
  .map(name=>registerPlugin<{stop():Promise<void>}>(name));

const TripScreen = lazy(() => import('./modules/trip/TripScreen').then(m => ({ default: m.TripScreen })));
const PaymentScreen = lazy(() => import('./modules/payment/PaymentScreen').then(m => ({ default: m.PaymentScreen })));
const GuideScreen = lazy(() => import('./modules/guide/GuideScreen').then((m) => ({ default: m.GuideScreen })));
const SceneScreen = lazy(() => import('./modules/scene/SceneScreen').then((m) => ({ default: m.SceneScreen })));
const MemoryScreen = lazy(() => import('./modules/scene/MemoryScreen').then((m) => ({ default: m.MemoryScreen })));
const ReadScreen = lazy(() => import('./modules/read/ReadScreen').then((m) => ({ default: m.ReadScreen })));
const SocialScreen = lazy(() => import('./modules/social/SocialScreen').then((m) => ({ default: m.SocialScreen })));
const KioskScreen = lazy(() => import('./modules/kiosk/KioskScreen').then((m) => ({ default: m.KioskScreen })));
const SoundScreen = lazy(() => import('./modules/sound/SoundScreen').then((m) => ({ default: m.SoundScreen })));
const TalkScreen = lazy(() => import('./modules/sign/TalkScreen').then((m) => ({ default: m.TalkScreen })));
const MediaScreen = lazy(() => import('./modules/media/MediaScreen').then((m) => ({ default: m.MediaScreen })));
const ControlScreen = lazy(() => import('./modules/control/ControlScreen').then((m) => ({ default: m.ControlScreen })));
const RoutesScreen = lazy(() => import('./modules/routes/RoutesScreen').then((m) => ({ default: m.RoutesScreen })));
const ClassScreen = lazy(() => import('./modules/media/ClassScreen').then((m) => ({ default: m.ClassScreen })));
const BrailleScreen = lazy(() => import('./modules/braille/BrailleScreen').then((m) => ({ default: m.BrailleScreen })));

const See = lazy(() => import('./modules/see/See'));
const Assistant = lazy(() => import('./modules/assistant/Assistant'));
const DeviceCheck = lazy(() => import('./modules/check/DeviceCheck'));
const Access = lazy(()=>import('./modules/companion/Access'));
const Companion = lazy(()=>import('./modules/companion/Companion'));
const CheckoutHub = lazy(()=>import('./modules/payment/CheckoutHub'));
const Walkthrough = lazy(()=>import('./modules/tour/Walkthrough'));
const PracticeReview = lazy(()=>import('./modules/payment/PracticeReview'));
import { TourBar } from './modules/tour/TourBar';
const Library = lazy(() => import('./modules/library/Library'));
const Updates = lazy(() => import('./modules/updates/Updates'));
const Plans = lazy(() => import('./modules/plans/Plans'));
const Notebook = lazy(() => import('./modules/notebook/Notebook'));
const CheckIn = lazy(() => import('./modules/checkin/CheckIn'));
const Errands = lazy(() => import('./modules/errands/Errands'));
const Reports = lazy(() => import('./modules/reports/Reports'));
const MediaAccess = lazy(() => import('./modules/see/MediaAccess'));
const SCREENS: Record<string, React.ComponentType> = {
  '/tour':Walkthrough,
  '/sample-review':PracticeReview,
  '/access': Access, '/companion': Companion, '/checkout': CheckoutHub,
  '/see': See, '/narrate': MediaAccess,
  '/assistant': Assistant, '/check': DeviceCheck,
  '/library': Library, '/updates': Updates, '/plans': Plans, '/notebook': Notebook,
  '/checkin': CheckIn, '/errands':Errands, '/reports':Reports,
  '/tools': ToolsScreen, '/stopped': StoppedScreen, '/setup': Onboarding, '/trip': TripScreen, '/pay': PaymentScreen,
  '/guide': GuideScreen, '/scene': SceneScreen, '/memory': MemoryScreen, '/read': ReadScreen, '/social': SocialScreen,
  '/kiosk': KioskScreen, '/sound': SoundScreen, '/talk': TalkScreen, '/media': MediaScreen, '/control': ControlScreen,
  '/routes': RoutesScreen, '/braille': BrailleScreen, '/class': ClassScreen, '/settings': Settings, '/howto': HowTo
};

export function App() {
  const profile = useProfile();
  const { path } = useRoute();
  const [ask, setAsk] = useState<{ open: boolean; listen: boolean }>({ open: false, listen: false });
  const [help, setHelp] = useState(false);
  const { event } = useCaption();
  useEffect(()=>onStopAll(()=>{
    resetSession();
    if (!document.hidden) for(const service of externalSessions) void service.stop().catch(()=>{});
  }),[]);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = profile.theme;
    root.classList.toggle('large', profile.largeText);
    root.classList.toggle('contrast', profile.contrast);
    root.classList.toggle('reduce-motion', profile.reducedMotion);
    root.lang = profile.language.startsWith('hi') ? 'hi' : 'en';
  }, [profile.theme, profile.largeText, profile.language, profile.contrast, profile.reducedMotion]);

  useEffect(() => {
    if (profile.voiceControl) startVoiceControl();
    return () => stopVoiceControl();
  }, [profile.voiceControl, profile.language]);

  useEffect(() => profile.shakeSos ? installShakeSos() : undefined, [profile.shakeSos]);

  function closeAsk() { setAsk({ open: false, listen: false }); }
  function closeHelp() { setHelp(false); clearContactDraft(); }
  useEffect(() => {
    const onSos = () => { closeAsk(); setHelp(true); };
    const unsubscribe = onStopAll(() => {
      closeAsk(); closeHelp();
      updateProfile({voiceControl: false, shakeSos: false});
    });
    window.addEventListener('guide:sos', onSos);
    return () => { window.removeEventListener('guide:sos', onSos); unsubscribe(); };
  }, []);
  useEffect(() => { closeAsk(); closeHelp(); }, [path]);
  useEffect(() => {
    // Hide plan controls during an urgent alert. Keep the approved step list
    // for deliberate resumption, but discard any unprocessed instructions.
    if (event?.priority === Priority.DANGER) { closeAsk(); closeHelp(); dropRequest(); }
  }, [event]);

  const Screen = SCREENS[path];
  return (
    <>
      <a href="#content" className="skip" onClick={event => {
        event.preventDefault();
        document.getElementById('content')?.focus();
      }}>Skip to content</a>
      <AlertLayer />
      <ReminderCaption />
      <VoiceIndicator />
      <div id="content" className="app" tabIndex={-1}>
        <JourneyProgress/>
        <TourBar/>
        <Suspense fallback={<main className="screen"><p className="muted center loading">Loading…</p></main>}>
          {Screen ? <Screen key={path==='/access'?location.hash:path} /> : <Home onAsk={(l) => setAsk({ open: true, listen: l })} />}
        </Suspense>
      </div>
      <BottomBar onAsk={(l) => setAsk({ open: true, listen: l })} onHelp={() => setHelp(true)} />
      <AskSheet open={ask.open} startListening={ask.listen} onClose={closeAsk} />
      <HelpSheet open={help} onClose={closeHelp} />
      <HeadPointer />
    </>
  );
}
