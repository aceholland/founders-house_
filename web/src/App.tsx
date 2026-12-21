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

const SCREENS: Record<string, React.ComponentType> = {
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
  }, [profile.voiceControl]);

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
    if (event?.priority === Priority.DANGER) { closeAsk(); closeHelp(); }
  }, [event]);

  const Screen = SCREENS[path];
  return (
    <>
      <a href="#content" className="skip" onClick={event => {
        event.preventDefault();
        document.getElementById('content')?.focus();
      }}>Skip to content</a>
      <AlertLayer />
      <VoiceIndicator />
      <div id="content" className="app" tabIndex={-1}>
        <Suspense fallback={<main className="screen"><p className="muted center loading">Loading…</p></main>}>
          {Screen ? <Screen key={path} /> : <Home onAsk={(l) => setAsk({ open: true, listen: l })} />}
        </Suspense>
      </div>
      <BottomBar onAsk={(l) => setAsk({ open: true, listen: l })} onHelp={() => setHelp(true)} />
      <AskSheet open={ask.open} startListening={ask.listen} onClose={closeAsk} />
      <HelpSheet open={help} onClose={closeHelp} />
      <HeadPointer />
    </>
  );
}
