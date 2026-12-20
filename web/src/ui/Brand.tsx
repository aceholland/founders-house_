import { useResources } from '../core/resources';
import { useCopy } from '../core/i18n';

export function Flower() {
  return <svg aria-hidden="true" width="34" height="34" viewBox="0 0 80 80">
    <g fill="currentColor">{Array.from({length:12}, (_,i) =>
      <rect key={i} x="34" y="1" width="12" height="45" rx="6" transform={'rotate('+i*30+' 40 40)'}/>)}<circle cx="40" cy="40" r="20"/></g>
    <path fill="none" stroke="var(--paper)" strokeWidth="4.25" strokeLinecap="round" d="M34 33v3m12-3v3M31 43q8 12 18 0"/>
  </svg>;
}

export function SensorStatus() {
  const t = useCopy();
  const inputs:Record<string,string> = {
    camera:t('Camera','कैमरा'), pointer:t('Front camera','फ्रंट कैमरा'),
    microphone:t('Mic','माइक'), motion:t('Motion','गति'), location:t('Location','स्थान')
  };
  const names = useResources().filter(name=>name in inputs).map(name=>inputs[name]);
  return <span className="sensor-status" role="status" data-active={!!names.length}>
    <i/>{names.length ? [...new Set(names)].join(' · ') : t('Sensors off','सेंसर बंद')}
  </span>;
}

export function Masthead() {
  return <header className="riri-head"><strong><Flower/>Riri 5.2</strong><SensorStatus/></header>;
}

export function Trail() {
  return <svg className="trail" aria-hidden="true" viewBox="0 0 140 140">
    <path fill="#f5b7d5" d="M65 140a53 53 0 1 1 75-71v71Z"/>
    <path d="M54 31C99 8 131 56 90 61S9 39 14 81s68 0 76 36" fill="none" stroke="#1c191b" strokeWidth="3.7" strokeLinecap="round" strokeDasharray="6 9"/>
    <path transform="rotate(14 48 27)" d="M65 28q0 14-17 31Q30 39 30 28a17.5 17.5 0 0 1 35 0" fill="#1c191b"/>
    <circle cx="49" cy="28" r="7" fill="#fffaf1"/><circle cx="90" cy="119" r="10" fill="#1c191b"/><circle cx="90" cy="119" r="5" fill="#fffbec"/>
    <path d="m119 9 4 12 11 3-11 4-4 12-4-12-11-4 11-3Z" fill="#fffcf2"/>
  </svg>;
}
