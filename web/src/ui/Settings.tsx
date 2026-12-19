import { AIDS, defaultsForNeeds, GestureAction, Need, resetProfile, updateProfile, useProfile } from '../core/profile';
import { speak } from '../core/speech';
import { vibrate, HAPTICS, canVibrate } from '../core/haptics';
import { forgetAll } from '../modules/scene/memory';
import { clearPins } from '../modules/routes/pins';
import { useRoute } from '../core/nav';
import { Button, Card, Field, More, Note, Screen, Segmented, Slider, Toggle } from './kit';
import { OfflineCard } from './Offline';
import { useVoiceActions } from '../core/voice';

const ACTIONS: { value: GestureAction; label: string }[] = [
  { value: 'click', label: 'Select' }, { value: 'back', label: 'Back' }, { value: 'home', label: 'Home' }, { value: 'scroll', label: 'Scroll' },
  { value: 'sos', label: 'Help / SOS' }, { value: 'guide', label: 'Open Guide' }, { value: 'sound', label: 'Open Sound alerts' }, { value: 'none', label: 'Nothing' }
];

export function Settings() {
  const p = useProfile();
  const { params } = useRoute();
  const toggleNeed = (n: Need) => {
    const needs = p.needs.includes(n) ? p.needs.filter((x) => x !== n) : [...p.needs, n];
    updateProfile({ ...defaultsForNeeds(needs) });
  };

  useVoiceActions('Settings', [
    { say: ['speech on'], run: () => updateProfile({ speech: true }) },
    { say: ['speech off'], run: () => updateProfile({ speech: false }) },
    { say: ['vibration on'], run: () => updateProfile({ vibration: true }) },
    { say: ['vibration off'], run: () => updateProfile({ vibration: false }) },
    { say: ['large text', 'bigger text'], run: () => updateProfile({ largeText: true }) },
    { say: ['normal text', 'smaller text'], run: () => updateProfile({ largeText: false }) },
    { say: ['hindi', 'हिंदी'], run: () => updateProfile({ language: 'hi-IN' }) },
    { say: ['english'], run: () => updateProfile({ language: 'en-IN' }) },
    { say: ['speak faster', 'faster'], run: () => updateProfile({ speechRate: Math.min(1.6, p.speechRate + 0.2) }) },
    { say: ['speak slower', 'slower'], run: () => updateProfile({ speechRate: Math.max(0.6, p.speechRate - 0.2) }) },
    { say: ['dark theme', 'dark mode'], run: () => updateProfile({ theme: 'dark' }) },
    { say: ['light theme', 'light mode'], run: () => updateProfile({ theme: 'light' }) },
    { say: ['voice control off'], run: () => updateProfile({ voiceControl: false }) }
  ]);

  return (
    <Screen title="Settings" subtitle="Your profile stays on this device" icon="settings">
      <Card>
        <h2 className="card-title">Who uses Guide</h2>
        <div className="need-chips">
          {(['vision', 'hearing', 'mobility'] as Need[]).map((n) => (
            <button key={n} className={`chip ${p.needs.includes(n) ? 'chip-on' : ''}`} aria-pressed={p.needs.includes(n)} onClick={() => toggleNeed(n)}>
              {n === 'vision' ? 'Seeing' : n === 'hearing' ? 'Hearing' : 'Moving'}
            </button>
          ))}
        </div>
        <p className="muted small">Changing this applies suggested output settings. You can still adjust each one below.</p>
      </Card>

      <Card>
        <h2 className="card-title">How Guide reaches you</h2>
        <Toggle label="Speech" hint="Spoken warnings and answers" checked={p.speech} onChange={(v) => updateProfile({ speech: v })} />
        <Toggle label="Vibration" hint={canVibrate() ? 'A distinct pattern for each alert' : 'Not supported by this browser or device'} checked={p.vibration} onChange={(v) => { updateProfile({ vibration: v }); if (v) vibrate([...HAPTICS.near]); }} />
        <Toggle label="Captions" hint="Every alert also shown as text" checked={p.captions} onChange={(v) => updateProfile({ captions: v })} />
        <Toggle label="Large text" checked={p.largeText} onChange={(v) => updateProfile({ largeText: v })} />
        <Toggle label="Voice control" hint="Guide listens all the time; every screen works by speaking. Say “help” to hear commands." checked={p.voiceControl} onChange={(v) => updateProfile({ voiceControl: v })} />
        <Toggle label="Shake for help" hint="Shake the phone firmly three times to open Help (SOS)" checked={p.shakeSos} onChange={(v) => updateProfile({ shakeSos: v })} />
        <More title="More output options">
          <Toggle label="Directional tones" hint="Beeps come from the hazard's side (use headphones)" checked={p.spatialTones} onChange={(v) => updateProfile({ spatialTones: v })} />
          <Toggle label="Braille vibration" hint="Spells the first word of an alert as six-dot vibration" checked={p.brailleVibration} onChange={(v) => updateProfile({ brailleVibration: v })} />
          <div className="row-wrap">
            <span className="row-label">Language</span>
            <Segmented label="Language" value={p.language} onChange={(v) => updateProfile({ language: v })} options={[{ value: 'en-IN', label: 'English' }, { value: 'hi-IN', label: 'हिन्दी' }]} />
          </div>
          <Slider label="Speaking speed" value={p.speechRate} min={0.6} max={1.6} step={0.1} format={(v) => `${v.toFixed(1)}×`} onChange={(v) => updateProfile({ speechRate: v })} />
          <Button icon="sound" onClick={() => speak(p.language === 'hi-IN' ? 'यह आवाज़ का परीक्षण है' : 'This is how Guide sounds.', { interrupt: true, force: true })}>Test voice</Button>
          <div className="row-wrap">
            <span className="row-label">Theme</span>
            <Segmented label="Theme" value={p.theme} onChange={(v) => updateProfile({ theme: v })} options={[{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} />
          </div>
        </More>
      </Card>

      <Card>
        <h2 className="card-title">Walking and mobility aid</h2>
        <div className="field">
          <label htmlFor="aid">Mobility aid</label>
          <select id="aid" value={p.aid} onChange={(e) => { const a = AIDS.find((x) => x.id === e.target.value)!; updateProfile({ aid: a.id, widthCm: Math.max(p.widthCm, a.minWidthCm) }); }}>
            {AIDS.map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}
          </select>
        </div>
        <Slider label="Warning distance (sensitivity)" value={p.sensitivity} min={0} max={1} step={0.05} format={(v) => `${(2 + 2.5 * v).toFixed(1)} m`} onChange={(v) => updateProfile({ sensitivity: v })} />
        <More title="Body and camera">
          <Slider label="Width you need" value={p.widthCm} min={50} max={130} step={5} format={(v) => `${v} cm`} onChange={(v) => updateProfile({ widthCm: v })} />
          <Slider label="Phone height when walking" value={p.cameraHeightCm} min={60} max={170} step={5} format={(v) => `${v} cm`} onChange={(v) => updateProfile({ cameraHeightCm: v })} />
          <Slider label="Distance calibration" value={p.focalScale} min={0.6} max={1.6} step={0.01} format={(v) => `${v.toFixed(2)}×`} onChange={(v) => updateProfile({ focalScale: v })} />
        </More>
      </Card>

      <Card>
        <h2 className="card-title">Hands-free gestures</h2>
        <Slider label="Gesture size needed" value={p.gestureSize} min={0.15} max={0.85} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => updateProfile({ gestureSize: v })} />
        <Slider label="Hold time" value={p.holdMs} min={150} max={1500} step={50} format={(v) => `${v} ms`} onChange={(v) => updateProfile({ holdMs: v })} />
        <Slider label="Dwell to select" value={p.dwellMs} min={500} max={3000} step={100} format={(v) => `${(v / 1000).toFixed(1)} s`} onChange={(v) => updateProfile({ dwellMs: v })} />
        <More title="What each gesture does">
          {([['smile', 'Smile'], ['brows', 'Raise eyebrows'], ['mouth', 'Open mouth']] as const).map(([k, label]) => (
            <div className="field" key={k}>
              <label htmlFor={`g-${k}`}>{label}</label>
              <select id={`g-${k}`} value={p[k]} onChange={(e) => updateProfile({ [k]: e.target.value as GestureAction })}>
                {ACTIONS.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
              </select>
            </div>
          ))}
        </More>
      </Card>

      <Card>
        <h2 className="card-title">People</h2>
        <Field label="Your name (alert when someone says it)" value={p.wakeName} onChange={(v) => updateProfile({ wakeName: v })} placeholder="e.g. Asha" />
        <More title="Trusted contact" open={params.get('section') === 'contact'}>
          <Field label="Contact name" value={p.contactName} onChange={(v) => updateProfile({ contactName: v })} />
          <Field label="Contact phone" value={p.contactPhone} onChange={(v) => updateProfile({ contactPhone: v })} type="tel" inputMode="tel" placeholder="+91…" />
        </More>
      </Card>

      <OfflineCard />

      <Card>
        <h2 className="card-title">Privacy and data</h2>
        <p className="muted small">Camera and microphone are used only while a tool is open. Nothing is uploaded. Saved items stay in this browser.</p>
        <div className="button-row">
          <Button kind="ghost" icon="trash" onClick={() => { if (confirm('Delete all saved memories?')) forgetAll(); }}>Memories</Button>
          <Button kind="ghost" icon="trash" onClick={() => { if (confirm('Delete all hazard reports on this device?')) clearPins(); }}>Hazard reports</Button>
          <Button kind="ghost" icon="trash" onClick={() => { if (confirm('Delete taught signs and custom sounds?')) { localStorage.removeItem('guide.signs.v1'); localStorage.removeItem('guide.sounds.v1'); } }}>Signs & sounds</Button>
        </div>
        <Button kind="danger" onClick={() => { if (confirm('Reset your profile and start setup again?')) resetProfile(); }}>Reset profile</Button>
      </Card>

      <Note>Not yet tested with users. Before relying on Guide, test with a blind user, a deaf signer and a wheelchair user. Open-source models and data: see <a href="licenses/THIRD_PARTY.md" target="_blank" rel="noreferrer">licences</a>. Map data © OpenStreetMap contributors.</Note>
    </Screen>
  );
}
