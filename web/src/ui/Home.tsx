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
  const picks = recommended(profile.needs);
  const pickIds = new Set(picks.map((t) => t.id));
  const recent = log.filter((l) => l.priority > Priority.INFO).slice(0, 3);

  useVoiceActions('Home', []);
  return (
    <main className="screen home">
      <header className="home-head">
        <div>
          <p className="muted">{greeting()}</p>
          <h1 id="home-title" tabIndex={-1}>Guide</h1>
        </div>
        <button className="profile-chip" onClick={() => navigate('/settings')} aria-label="Profile and settings">
          <Icon name="user" size={18} />
          <span>{profile.needs.length ? profile.needs.map((n) => n[0].toUpperCase() + n.slice(1)).join(' · ') : 'Set up'}</span>
        </button>
      </header>

      <button className="ask-card" onClick={() => onAsk(true)}>
        <span className="ask-icon"><Icon name="mic" size={26} /></span>
        <span className="ask-text">
          <strong>Ask or tell Guide</strong>
          <span className="muted">“What is in front of me?” · “Listen for horns”</span>
        </span>
      </button>

      {control.running && (
        <button className="live-strip" onClick={() => navigate('/control')}>
          <span className="live-dot" /> Hands-free control is on <Icon name="chevron" size={18} />
        </button>
      )}

      <section aria-labelledby="for-you">
        <h2 id="for-you" className="section-title">For you</h2>
        <div className="pick-grid">
          {picks.map((t) => (
            <button key={t.id} className={`pick tone-${t.tone}`} onClick={() => navigate(`/${t.id}`)}>
              <span className="pick-icon"><Icon name={t.icon} size={28} /></span>
              <span className="pick-title">{t.title}</span>
              <span className="pick-blurb">{t.blurb}</span>
            </button>
          ))}
        </div>
      </section>

      <section aria-labelledby="all-tools">
        <h2 id="all-tools" className="section-title">All tools</h2>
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
      </section>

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

      <p className="footnote">Runs on this device and keeps working offline after the first visit. Guide complements a cane, guide dog, wheelchair or interpreter. It does not replace them.</p>
    </main>
  );
}
