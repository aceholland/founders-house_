import { useRef } from 'react';
import { navigate } from '../core/nav';
import { useAlertLog, Priority } from '../core/feedback';
import { useProfile } from '../core/profile';
import { recommended, TOOLS, Tool } from '../core/tools';
import { useControl } from '../modules/control/engine';
import { Icon } from './Icon';
import { useVoiceActions } from '../core/voice';

const GROUPS: { id: Tool['group']; title: string; hint: string }[] = [
  { id: 'See', title: 'Seeing', hint: 'For blind and low-vision users' },
  { id: 'Hear', title: 'Hearing', hint: 'For deaf and hard-of-hearing users' },
  { id: 'Move', title: 'Moving', hint: 'For wheelchair and motor-impaired users' },
  { id: 'Touch', title: 'Touch', hint: 'For deafblind users and silent reading' }
];

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

export function Home({ onAsk }: { onAsk: (listen: boolean) => void }) {
  const profile = useProfile();
  const control = useControl();
  const log = useAlertLog();
  const picks = recommended(profile.needs).filter(t => t.id !== 'braille');
  const pickIds = new Set(recommended(profile.needs).map((t) => t.id));
  const recent = log.filter((l) => l.priority > Priority.INFO).slice(0, 3);

  const directory = useRef<HTMLDetailsElement>(null);
  const tactile = profile.needs.includes('vision') && profile.needs.includes('hearing');
  const voice = !profile.needs.includes('hearing') && profile.voiceControl;
  const showTools = () => {
    if (!directory.current) return;
    directory.current.open = true;
    directory.current.scrollIntoView({ block: 'start' });
    directory.current.querySelector('summary')?.focus();
  };
  useVoiceActions('Home', [
    { say: ['all tools', 'more tools', 'show all tools'], run: showTools }
  ]);
  return (
    <main className="screen home">
      <header className="home-head">
        <div>
          <p className="muted">{greeting()}</p>
          <h1 id="home-title" tabIndex={-1}>Guide Agent</h1>
        </div>
        <button className="profile-chip" onClick={() => navigate('/settings')} aria-label="Profile and settings">
          <Icon name="user" size={22} />
        </button>
      </header>

      <button className="ask-card" onClick={() => tactile ? navigate('/braille') : onAsk(voice)}>
        <span className="ask-icon"><Icon name={tactile ? 'dots' : voice ? 'mic' : 'chat'} size={26} /></span>
        <span className="ask-text">
          <strong>{tactile ? 'Read by touch' : voice ? 'Speak to Guide' : 'Type a request'}</strong>
          <span className="muted">{tactile ? 'Six-dot Braille and vibration' : voice ? 'Try “Read text” or “Start Guide”' : 'Ask for a tool or describe a task'}</span>
        </span>
      </button>

      {control.running && (
        <button className="live-strip" onClick={() => navigate('/control')}>
          <span className="live-dot" /> Hands-free control is on <Icon name="chevron" size={18} />
        </button>
      )}

      <section aria-labelledby="for-you">
        <h2 id="for-you" className="section-title">Your tools</h2>
        <div className="pick-grid">
          {picks.map((t) => (
            <button key={t.id} className={`pick tone-${t.tone}`} onClick={() => navigate('/' + t.id + (['guide', 'sound'].includes(t.id) ? '?auto=1' : ''))}>
              <span className="pick-icon"><Icon name={t.icon} size={28} /></span>
              <span className="pick-title">{t.id === 'guide' ? 'Check for obstacles' : t.id === 'sound' ? 'Start sound alerts' : t.title}</span>
              <Icon name="chevron" size={18} />
            </button>
          ))}
        </div>
      </section>

      <details className="directory" ref={directory}>
        <summary>More tools</summary>
        <div className="groups">
          {GROUPS.map((g) => {
            const tools = TOOLS.filter((t) => t.group === g.id && !pickIds.has(t.id));
            if (!tools.length) return null;
            return (
              <div key={g.id} className="group">
                <h3 className="group-title">{g.title}</h3>
                <ul className="tool-list">
                  {tools.map((t) => (
                    <li key={t.id}>
                      <button className={`tool-row tone-${t.tone}`} onClick={() => navigate(`/${t.id}`)}>
                        <span className="tool-icon"><Icon name={t.icon} /></span>
                        <span className="tool-text"><span className="tool-title">{t.title}</span><span className="tool-blurb">{t.blurb}</span></span>
                        <Icon name="chevron" size={18} className="chev" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      </details>

      {recent.length > 0 && (
        <section aria-labelledby="recent">
          <h2 id="recent" className="section-title">Recent alerts</h2>
          <ul className="recent">
            {recent.map((r) => (
              <li key={r.at}><span className={`dot dot-${r.priority === Priority.DANGER ? 'danger' : 'warn'}`} />{r.message}<span className="muted small">{new Date(r.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span></li>
            ))}
          </ul>
        </section>
      )}

      <p className="footnote">{tactile ? 'Use the six touch zones to feel each cell.' : profile.needs.includes('hearing') ? 'Use Talk for live captions and typed replies.' : 'Keep using your cane or mobility aid. Guide can miss hazards.'}</p>
    </main>
  );
}
