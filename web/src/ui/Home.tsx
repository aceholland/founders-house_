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
import { VoiceStartButton } from './Shell';
import { Capacitor } from '@capacitor/core';
import { lanes } from '../modules/companion/Access';
import '../modules/see/see.css';

function LiveEntry({compact=false}:{compact?:boolean}) {
  const t = useCopy();
  return <div className="live-entry">
    <button className="see-entry" onClick={() => navigate('/see')}>
      <span className="see-eye"><Icon name="eye" size={32}/></span>
      <span><strong>{t('See with Riri','रिरी के साथ देखें')}</strong>
      <small>{t('Walk, read and ask','चलें, पढ़ें और सवाल पूछें')}</small></span>
      <Icon name="upRight" size={23}/>
    </button>
    {!compact&&<QuickDeviceTools/>}
  </div>;
}

function QuickDeviceTools(){
  const t=useCopy();
  return <div className="live-entry">
    {Capacitor.isPluginAvailable('RiriScreen') && <button className="screen-link" onClick={()=>navigate('/narrate')}><Icon name="video"/>{t('Describe my screen','मेरी स्क्रीन बताएँ')}<Icon name="chevron"/></button>}
    {Capacitor.isPluginAvailable('RiriActions') && <div className="two-tiles">
      <button className="screen-link" style={{background:'#dbe7ad'}} onClick={()=>navigate('/assistant')}><Icon name="mic"/>{t('Phone assistant','फोन सहायक')}</button>
      <button className="screen-link" style={{background:'#ffc4dc'}} onClick={()=>navigate('/check')}><Icon name="check"/>{t('Device check','डिवाइस जाँच')}</button>
    </div>}
  </div>;
}

function DailyTools(){
  const t=useCopy();
  const live=Capacitor.isPluginAvailable('RiriActions');
  const entries=[
    ['library','book','azure',t('Library','लाइब्रेरी'),t('Read a file or describe a photo','फ़ाइल पढ़ें या फ़ोटो का वर्णन सुनें')],
    ['notebook','chat','honey',t('Notebook','नोटबुक'),t('Ask questions about a passage','अनुच्छेद पर सवाल पूछें')],
    ...(live?[
      ['plans','route','leaf',t('Daily plans','मेरी योजनाएँ'),t('Routines, appointments and drafts','दिनचर्या, अपॉइंटमेंट और ड्राफ़्ट')],
      ['checkin','memory','blush',t('Check-ins','रिमाइंडर'),t('Time, battery and place alerts','समय, बैटरी और स्थान के संकेत')],
      ['updates','bell','azure',t('My updates','मेरे अपडेट'),t('Choose which app alerts to hear','ऐप की सूचनाएँ चुनें')],
      ['errands','route','honey',t('Errands','ज़रूरी काम'),t('Plan a ride, shop or choose a meal','यात्रा, ख़रीदारी या भोजन की योजना')],
      ['reports','card','leaf',t('Reports','रिपोर्ट'),t('Expenses and repair summaries','खर्च और मरम्मत का सारांश')]
    ]:[])
  ];
  return <section className="riri-group"><h2>{t('Daily tools','दैनिक साधन')}</h2>
    {entries.map(([route,icon,tone,title,detail])=><button className="pref-link" key={route} onClick={()=>navigate('/'+route)}>
      <span className={'orb '+tone}><Icon name={icon}/></span><span>{title}<small>{detail}</small></span><Icon name="chevron" size={18}/>
    </button>)}
  </section>;
}

export function Home({ onAsk }: { onAsk: (listen: boolean) => void }) {
  const p = useProfile();
  const t = useCopy();
  const [main, ...tiles] = homeCards(p);
  const labels = [p.captions && t('Captions','कैप्शन'), p.vibration && t('Vibration','कंपन'), p.speech && t('Speech','आवाज़')].filter(Boolean);
  const recent = useAlertLog().filter(r => r.priority > Priority.INFO).slice(0, 3);
  const clinic = main.id === 'trip';
  const openShortcut = (id:string) => navigate(id==='pay' ? '/checkout' : '/'+id);
  useVoiceActions('Home', [{ say:['share my screen','describe my screen','screen description'], run:()=>navigate('/narrate') }]);

  return <main className="screen riri-home" aria-labelledby="home-title">
    <Masthead/>
    <div className="welcome">
      <h1 id="home-title" tabIndex={-1}>{p.wakeName.trim() ? t('Hello, ', 'नमस्ते, ') + p.wakeName.trim().split(/\s+/)[0] + '.' : t('Hello there.', 'नमस्ते।')}</h1>
      <p>{t('How can I help today?', 'आज मैं क्या मदद करूँ?')}</p>
    </div>
    <LiveEntry compact/>
    <VoiceStartButton/>
    <div className="v51-actions">
      <button onClick={()=>navigate('/checkout')}><Icon name="qr"/>{t('Scan & pay','स्कैन और भुगतान')}</button>
      <button onClick={()=>navigate('/companion?model=1')}><Icon name="download"/>{t('Gemma setup','जेम्मा सेटअप')}</button>
    </div>
    <div className="v5-modes" role="group" aria-label={t('Access tools','सहायक साधन')}>
      {lanes.map(l=><button key={l.id} className={l.color} onClick={()=>navigate('/access?mode='+l.id)}>
        <span><Icon name={l.icon} size={25}/><Icon name="upRight" size={18}/></span>
        <strong>{t(l.name,l.hi)}</strong>
        <small>{t(l.for,l.hindi)}</small>
      </button>)}
    </div>
    <button className="pref-link v5-planner" onClick={()=>navigate('/companion')}>
      <span className="orb blush"><Icon name="route" size={24}/></span>
      <span>{t('Plan with Riri','रिरी के साथ योजना बनाएँ')}<small>{t('One request, several steps','एक अनुरोध, कई कदम')}</small></span><Icon name="chevron"/>
    </button>
    <button className="pref-link tour-entry" onClick={()=>navigate('/tour')}>
      <span className="orb honey"><Icon name="video" size={24}/></span>
      <span>{t('Feature walkthrough','फ़ीचर गाइड')}<small>{t('Listen and try each step','सुनें और हर चरण आज़माएँ')}</small></span>
      <Icon name="chevron"/>
    </button>
    <button className="quick-ask" onClick={() => onAsk(false)}>
      <span className="orb blush"><Icon name="mic" size={21}/></span>{t('Ask Riri','रिरी से पूछें')}
      <span className="sound-bars" aria-hidden>{[13,25,18,31,21,12].map(h => <i key={h} style={{height:h}}/>)}</span>
    </button>
    <QuickDeviceTools/>
    <section aria-labelledby="your-heading">
      <div className="your-heading"><h2 id="your-heading">{t('For you','आपके लिए')}</h2>
        <button onClick={() => navigate('/tools')}>{t('All tools','सभी टूल')}</button>
      </div>
      <div className="home-grid">
        <button className="hero-task" onClick={() => openShortcut(main.id)}>
          <span>{clinic ? t('Clinic visit','क्लिनिक') : t('My shortcut','मेरा शॉर्टकट')}</span>
          <strong>{t(main.title,hindiTitles[main.id])}</strong>
          <span className="task-link">{clinic ? t('Read slip','पर्ची पढ़ें') : t('Open','खोलें')}<Icon name="arrow" size={17}/></span>
          <Trail/>
        </button>
        <div className="two-tiles">{tiles.map((item,i) => <button key={item.id} className={'tool-tile '+ (i ? 'blush' : 'azure')} onClick={() => openShortcut(item.id)}>
          <span><Icon name={item.id === 'sound' ? 'sound' : item.icon} size={39}/><Icon name="upRight" size={19}/></span>
          <strong>{t(item.title,hindiTitles[item.id])}</strong></button>)}</div>
        <button className="pref-link" onClick={() => navigate(p.onboarded ? '/settings' : '/setup')}>
          <span className="orb leaf"><Icon name="settings"/></span>
          <span>{t('My preferences','मेरी पसंद')}<small>{labels.slice(0,2).join(' · ') || t('Choose feedback','संकेत चुनें')}</small></span>
          <Icon name="chevron" size={20}/>
        </button>
      </div>
    </section>
    <DailyTools/>
    <p className="home-foot">{Capacitor.isPluginAvailable('RiriBank') ? t('Riri 5.2 · Approve payments in your UPI app','रिरी 5.2 · भुगतान UPI ऐप में मंज़ूर करें') : t('Prototype · Practice payments only','प्रोटोटाइप · केवल अभ्यास भुगतान')}</p>
    {!!recent.length && <section><h2>{t('Recent alerts','हाल के संकेत')}</h2><ul className="recent">{recent.map((r,i) =>
      <li key={i}>{r.message}<time className="small muted">{new Date(r.at).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}</time></li>)}</ul></section>}
  </main>;
}

export function ToolsScreen() {
  const t = useCopy();
  return <Screen title={t('All tools','सभी टूल')} subtitle={t('Choose a tool to get started.','एक टूल चुनें।')}>
    <LiveEntry/>
    <DailyTools/>
    <div className="two-tiles">
      <Button icon="route" onClick={() => navigate('/trip')}>{t('Clinic visit','क्लिनिक')}</Button>
      <Button icon="qr" onClick={() => navigate('/checkout')}>{t('Scan & pay','स्कैन और भुगतान')}</Button>
    </div>
    {location.protocol === 'file:' && <p className="note note-info">Browser demo · Use the Android app for offline camera models, sign videos and maps.</p>}
    {(['See','Hear','Move','Touch'] as const).map((group,i) => {
      const buttons=TOOLS.filter(tool => tool.group === group).map(tool =>
          <button key={tool.id} className="pref-link" onClick={() => navigate('/'+tool.id)}>
            <span className={'orb '+['honey','azure','leaf','blush'][i]}><Icon name={tool.icon}/></span>
            <span>{t(tool.title,hindiTitles[tool.id])}<small>{tool.blurb}</small></span>
            <Icon name="chevron" size={18}/>
          </button>);
      return <section className="riri-group" key={group}>
        {group==='See' ? <details className="original-tools">
          <summary>{t('Open an individual See tool','अलग कैमरा टूल खोलें')}</summary>
          {buttons}</details> : <><h2>{t(group,['देखें','सुनें','चलें','स्पर्श'][i])}</h2>{buttons}</>}
      </section>;
    })}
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
