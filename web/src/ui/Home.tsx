import { navigate } from '../core/nav';
import { Priority, useAlertLog } from '../core/feedback';
import { useProfile } from '../core/profile';
import { TOOLS } from '../core/tools';
import { useVoiceActions } from '../core/voice';
import { useCopy, hindiTitles } from '../core/i18n';
import { Icon } from './Icon';
import { Screen, Button } from './kit';
import { Masthead, Trail } from './Brand';
import { homeCards } from './shortcuts';

export function Home({ onAsk }: { onAsk: (listen: boolean) => void }) {
  const p = useProfile();
  const t = useCopy();
  const [main, ...tiles] = homeCards(p);
  const labels = [p.captions && t('Captions','कैप्शन'), p.vibration && t('Vibration','कंपन'), p.speech && t('Speech','आवाज़')].filter(Boolean);
  const recent = useAlertLog().filter(r => r.priority > Priority.INFO).slice(0, 3);
  const clinic = main.id === 'trip';
  useVoiceActions('Home', []);

  return <main className="screen riri-home" aria-labelledby="home-title">
    <Masthead/>
    <div className="welcome">
      <h1 id="home-title" tabIndex={-1}>{p.wakeName.trim() ? t('Hello, ', 'नमस्ते, ') + p.wakeName.trim().split(/\s+/)[0] + '.' : t('Hello there.', 'नमस्ते।')}</h1>
      <p>{t('How can I help today?', 'आज मैं क्या मदद करूँ?')}</p>
    </div>
    <button className="quick-ask" onClick={() => onAsk(false)}>
      <span className="orb blush"><Icon name="mic" size={21}/></span>{t('Ask Riri','रिरी से पूछें')}
      <span className="sound-bars" aria-hidden>{[13,25,18,31,21,12].map(h => <i key={h} style={{height:h}}/>)}</span>
    </button>
    <section aria-labelledby="your-heading">
      <div className="your-heading"><h2 id="your-heading">{t('For you','आपके लिए')}</h2>
        <button onClick={() => navigate('/tools')}>{t('All 13 tools','सभी 13 टूल')}</button>
      </div>
      <div className="home-grid">
        <button className="hero-task" onClick={() => navigate('/'+main.id)}>
          <span>{clinic ? t('Clinic visit','क्लिनिक') : main.id === 'pay' ? t('Practice only','केवल अभ्यास') : t('My shortcut','मेरा शॉर्टकट')}</span>
          <strong>{t(main.title,hindiTitles[main.id])}</strong>
          <span className="task-link">{clinic ? t('Read slip','पर्ची पढ़ें') : t('Open','खोलें')}<Icon name="arrow" size={17}/></span>
          <Trail/>
        </button>
        <div className="two-tiles">{tiles.map((item,i) => <button key={item.id} className={'tool-tile '+ (i ? 'blush' : 'azure')} onClick={() => navigate('/'+item.id)}>
          <span><Icon name={item.id === 'sound' ? 'sound' : item.icon} size={39}/><Icon name="upRight" size={19}/></span>
          <strong>{t(item.title,hindiTitles[item.id])}</strong></button>)}</div>
        <button className="pref-link" onClick={() => navigate(p.onboarded ? '/settings' : '/setup')}>
          <span className="orb leaf"><Icon name="settings"/></span>
          <span>{t('My preferences','मेरी पसंद')}<small>{labels.slice(0,2).join(' · ') || t('Choose feedback','संकेत चुनें')}</small></span>
          <Icon name="chevron" size={20}/>
        </button>
      </div>
    </section>
    <p className="home-foot">{t('Prototype · Practice payments only','प्रोटोटाइप · केवल अभ्यास भुगतान')}</p>
    {!!recent.length && <section><h2>{t('Recent alerts','हाल के संकेत')}</h2><ul className="recent">{recent.map((r,i) =>
      <li key={i}>{r.message}<time className="small muted">{new Date(r.at).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}</time></li>)}</ul></section>}
  </main>;
}

export function ToolsScreen() {
  const t = useCopy();
  return <Screen title={t('All 13 tools','सभी 13 टूल')} subtitle={t('Choose a tool to get started.','एक टूल चुनें।')}>
    <div className="two-tiles">
      <Button icon="route" onClick={() => navigate('/trip')}>{t('Clinic visit','क्लिनिक')}</Button>
      <Button icon="qr" onClick={() => navigate('/pay')}>{t('Practice pay','भुगतान अभ्यास')}</Button>
    </div>
    {location.protocol === 'file:' && <p className="note note-info">Browser demo · Use the Android app for offline camera models, sign videos and maps.</p>}
    {(['See','Hear','Move','Touch'] as const).map((group,i) =>
      <section className="riri-group" key={group}>
        <h2>{t(group,['देखें','सुनें','चलें','स्पर्श'][i])}</h2>
        {TOOLS.filter(tool => tool.group === group).map(tool =>
          <button key={tool.id} className="pref-link" onClick={() => navigate('/'+tool.id)}>
            <span className={'orb '+['honey','azure','leaf','blush'][i]}><Icon name={tool.icon}/></span>
            <span>{t(tool.title,hindiTitles[tool.id])}<small>{tool.blurb}</small></span>
            <Icon name="chevron" size={18}/>
          </button>)}
      </section>)}
  </Screen>;
}

export function StoppedScreen() {
  const t = useCopy();
  return <main className="screen riri-home">
    <Masthead/>
    <div className="stopped-mark blush"><i/></div>
    <h1 id="screen-title" tabIndex={-1} className="riri-title">{t('All stopped.','सब बंद है।')}</h1>
    <p>{t('Riri closed the session and discarded any pending review.','सत्र और लंबित पुष्टि बंद कर दी गई है।')}</p>
    <Button kind="primary" icon="home" onClick={() => navigate('/')}>{t('Back home','होम')}</Button>
  </main>;
}
