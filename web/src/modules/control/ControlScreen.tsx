import { GestureAction, updateProfile, useProfile } from '../../core/profile';
import { canListen } from '../../core/speech';
import { Big, Button, Card, More, Note, Screen, Slider, Toggle } from '../../ui/kit';
import { startVoiceControl, stopVoiceControl, useVoiceActions, useVoiceState } from '../../core/voice';
import { recalibrate, setPointer, startControl, stopControl, useControl } from './engine';

const LABEL: Record<GestureAction, string> = {
  click: 'Select', back: 'Back', home: 'Home', scroll: 'Scroll down', sos: 'Help / SOS', guide: 'Open Guide', sound: 'Open Sound alerts', none: 'Nothing'
};

export function ControlScreen() {
  const p = useProfile();
  const c = useControl();
  const voice = useVoiceState();
  const voiceOn = voice.on;
  const heard = voice.error || voice.heard;
  const toggleVoice = () => (voiceOn ? stopVoiceControl() : startVoiceControl());
  useVoiceActions('Hands-free', [
    { say: ['turn on', 'start', 'on'], run: () => void startControl() },
    { say: ['turn off', 'off'], run: stopControl },
    { say: ['recalibrate', 'calibrate'], run: recalibrate }
  ]);

  const meter = (name: 'smile' | 'brows' | 'mouth', label: string, action: GestureAction) => (
    <div className="gesture" key={name}>
      <div className="row-between"><span className="row-label">{label}</span><span className="muted small">{LABEL[action]}</span></div>
      <div className="gmeter">
        <span className="gmeter-fill" style={{ width: `${Math.min(100, c.values[name] * 100)}%` }} />
        <span className="gmeter-mark" style={{ left: `${p.gestureSize * 100}%` }} />
        {c.hold[name] > 0 && <span className="gmeter-hold" style={{ width: `${c.hold[name] * 100}%` }} />}
      </div>
    </div>
  );

  return (
    <Screen title="Hands-free" subtitle="Head pointer, face gestures and voice" tone="movement" icon="cursor">
      <Card>
        <Big>{c.running ? (c.faceSeen ? 'Tracking your face' : 'Looking for your face…') : c.loading ? 'Starting…' : 'Hands-free control is off'}</Big>
        {c.last && <p className="muted small center">Last action: {c.last}</p>}
        {c.running ? (
          <div className="button-row">
            <Button kind="danger" big icon="stop" onClick={stopControl}>Turn off</Button>
            <Button big icon="target" onClick={recalibrate}>Recalibrate</Button>
          </div>
        ) : (
          <Button kind="primary" big icon="cursor" onClick={startControl} disabled={c.loading}>Turn on hands-free control</Button>
        )}
      </Card>
      {c.loading && <Button onClick={stopControl}>Cancel setup</Button>}
      {c.error && <Note kind="warn">{c.error}</Note>}

      {c.running && (
        <Card>
          <h2 className="card-title">Gestures</h2>
          {meter('smile', 'Smile', p.smile)}
          {meter('brows', 'Raise eyebrows', p.brows)}
          {meter('mouth', 'Open mouth', p.mouth)}
          <p className="muted small">The line marks how big a gesture must be. Hold it for {p.holdMs} ms to act.</p>
        </Card>
      )}

      <Card>
        <Toggle label="Head pointer" hint={`Move your head to move the pointer; rest on a button for ${(p.dwellMs / 1000).toFixed(1)} s to select`} checked={c.pointer} onChange={setPointer} />
        <Slider label="Gesture size needed" value={p.gestureSize} min={0.15} max={0.85} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => updateProfile({ gestureSize: v })} />
        <Slider label="Hold time" value={p.holdMs} min={150} max={1500} step={50} format={(v) => `${v} ms`} onChange={(v) => updateProfile({ holdMs: v })} />
        <Slider label="Dwell to select" value={p.dwellMs} min={500} max={3000} step={100} format={(v) => `${(v / 1000).toFixed(1)} s`} onChange={(v) => updateProfile({ dwellMs: v })} />
      </Card>

      <More title="Choose what each gesture does">
        {([['smile', 'Smile'], ['brows', 'Raise eyebrows'], ['mouth', 'Open mouth']] as const).map(([k, label]) => (
          <div className="field" key={k}>
            <label htmlFor={`cg-${k}`}>{label}</label>
            <select id={`cg-${k}`} value={p[k]} onChange={(e) => updateProfile({ [k]: e.target.value as GestureAction })}>
              {(Object.keys(LABEL) as GestureAction[]).map((a) => <option key={a} value={a}>{LABEL[a]}</option>)}
            </select>
          </div>
        ))}
      </More>

      <Card>
        <h2 className="card-title">Voice commands</h2>
        <p className="muted small">Keep listening for commands like “open guide”, “help me”, “go home”, “stop”, or in Hindi “मदद”, “नक्शा”, “रुको”.</p>
        <Button icon="mic" kind={voiceOn ? 'danger' : 'secondary'} onClick={toggleVoice} disabled={!canListen()}>{voiceOn ? 'Stop voice commands' : 'Start voice commands'}</Button>
        {heard && <p className="muted" role="status">{heard}</p>}
      </Card>

      <Note>Control keeps running while you use the other tools. A web app can only press buttons inside Riri; to control the whole phone, use Android Switch Access or Camera Switches.</Note>
    </Screen>
  );
}
