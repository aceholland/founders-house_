import { lazy, Suspense, useEffect, useState } from 'react';
import { useRoute } from './core/nav';
import { useProfile } from './core/profile';
import { Home } from './ui/Home';
import { Onboarding } from './ui/Onboarding';
import { Settings } from './ui/Settings';
import { AlertLayer, AskSheet, BottomBar, HeadPointer, HelpSheet, VoiceIndicator } from './ui/Shell';
import { startVoiceControl, stopVoiceControl } from './core/voice';
import { installShakeSos } from './core/shake';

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
  '/guide': GuideScreen, '/scene': SceneScreen, '/memory': MemoryScreen, '/read': ReadScreen, '/social': SocialScreen,
  '/kiosk': KioskScreen, '/sound': SoundScreen, '/talk': TalkScreen, '/media': MediaScreen, '/control': ControlScreen,
  '/routes': RoutesScreen, '/braille': BrailleScreen, '/class': ClassScreen, '/settings': Settings
};

export function App() {
  const profile = useProfile();
  const { path } = useRoute();
  const [ask, setAsk] = useState<{ open: boolean; listen: boolean }>({ open: false, listen: false });
  const [help, setHelp] = useState(false);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = profile.theme;
    root.classList.toggle('large', profile.largeText);
    root.lang = profile.language.startsWith('hi') ? 'hi' : 'en';
  }, [profile.theme, profile.largeText, profile.language]);

  // Voice control: on by default for blind users, so the whole app works without seeing it.
  useEffect(() => {
    if (!profile.onboarded || !profile.voiceControl) { stopVoiceControl(); return; }
    startVoiceControl();
    return stopVoiceControl;
  }, [profile.voiceControl, profile.onboarded, profile.language]);

  useEffect(() => { if (profile.shakeSos) installShakeSos(); }, [profile.shakeSos]);

  useEffect(() => {
    const onSos = () => setHelp(true);
    window.addEventListener('guide:sos', onSos);
    return () => window.removeEventListener('guide:sos', onSos);
  }, []);

  if (!profile.onboarded) return <Onboarding />;

  const Screen = SCREENS[path];
  return (
    <>
      <a href="#content" className="skip">Skip to content</a>
      <AlertLayer />
      <VoiceIndicator />
      <div id="content" className="app">
        <Suspense fallback={<main className="screen"><p className="muted center loading">Loading…</p></main>}>
          {Screen ? <Screen key={path} /> : <Home onAsk={(l) => setAsk({ open: true, listen: l })} />}
        </Suspense>
      </div>
      <BottomBar onAsk={(l) => setAsk({ open: true, listen: l })} onHelp={() => setHelp(true)} />
      <AskSheet open={ask.open} startListening={ask.listen} onClose={() => setAsk({ open: false, listen: false })} />
      <HelpSheet open={help} onClose={() => setHelp(false)} />
      <HeadPointer />
    </>
  );
}
