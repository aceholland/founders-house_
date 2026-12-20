import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';
import './riri.css';
import { isNative } from './core/speech';
import { android, liveActions } from './core/assistant';
import { navigate } from './core/nav';

if (liveActions()) void android.addListener('shortcut', ({page}) => {
  if (['assistant','check','see','talk','updates','library','plans','notebook','checkin','reports','errands'].includes(page) && !document.querySelector('dialog[open]')) navigate('/'+page);
}).catch(()=>{});

// Offline cache for the web version. The Android app already bundles every file.
if (!isNative && 'serviceWorker' in navigator) {
  import('virtual:pwa-register').then(({ registerSW }) => registerSW({ immediate: true })).catch(() => undefined);
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
