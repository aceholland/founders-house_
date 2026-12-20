import { GestureAction, updateProfile, useProfile } from '../../core/profile';
import { useEffect, useRef } from 'react';
import { canListen } from '../../core/speech';
import { Big, Button, Card, More, Note, Screen, Slider, Toggle } from '../../ui/kit';
import { startVoiceControl, stopVoiceControl, useVoiceActions, useVoiceState } from '../../core/voice';
import { controlVideo, pauseControl, recalibrate, resetFit, setPointer, skipFit, startControl, startFit, stopControl, useControl } from './engine';
import { useAndroidPointer } from './android';

const LABEL: Record<GestureAction, string> = {
  click: 'Select', back: 'Back', home: 'Home', scroll: 'Scroll down', sos: 'Help / SOS', guide: 'Open Guide', sound: 'Open Sound alerts', none: 'Nothing'
};

export function ControlScreen() {
  const p = useProfile();
  const c = useControl();
  const android = useAndroidPointer();
  const nativeOn = android.state.running || android.busy;
  const startLocal = () => { if (!nativeOn) void startControl(); };
  const personalise=()=>{if(!nativeOn){if(c.running)startFit();else void startControl(true);}};
  const preview=useRef<HTMLVideoElement>(null);
  useEffect(()=>{
    const video=preview.current;
    if(!c.running||!video)return;
    video.srcObject=controlVideo()?.srcObject??null;
    void video.play().catch(()=>undefined);
    return ()=>{video.pause();video.srcObject=null;};
  },[c.running]);
  const voice = useVoiceState();
  const voiceOn = voice.on;
  const heard = voice.error || voice.heard;
  const toggleVoice = () => (voiceOn ? stopVoiceControl() : startVoiceControl());
  useVoiceActions('Hands-free', [
    { say: ['turn on', 'start', 'on'], run: startLocal },
    { say: ['pause pointer','rest pointer','पॉइंटर रोकें'],run:pauseControl },
    { say: ['resume pointer','पॉइंटर चालू करो'],run:()=>{if(c.paused)startLocal();} },
    { say: ['personal calibration','learn gestures'],run:personalise },
    { say: ['skip gesture','skip step'],run:skipFit },
    { say: ['cancel calibration','reset gestures'],run:resetFit },
    { say: ['turn off', 'off', 'stop pointer'], run: () => { stopControl(); if (android.available) void android.stop(); } },
    ...(android.available ? [{ say: ['start android pointer', 'start phone control'], run: () => android.start(p.gestureSize, p.holdMs, p.dwellMs) }] : []),
    { say: ['recalibrate', 'calibrate'], run: recalibrate }
  ]);

  const meter = (name: 'smile' | 'brows' | 'mouth', label: string, action: GestureAction) => (
    <div className="gesture" key={name}>
      <div className="row-between"><span className="row-label">{label}</span><span className="muted small">{LABEL[action]}</span></div>
      <div className="gmeter">
        <span className="gmeter-fill" style={{ width: `${Math.min(100, c.values[name] * 100)}%` }} />
        <span className="gmeter-mark" style={{ left: `${(c.fit?.thresholds[name]??p.gestureSize) * 100}%` }} />
        {c.hold[name] > 0 && <span className="gmeter-hold" style={{ width: `${c.hold[name] * 100}%` }} />}
      </div>
    </div>
  );

  return (
    <Screen title="Hands-free" subtitle="Head pointer, face gestures and voice" tone="movement" icon="cursor">
      {android.available && <Card>
        <h2 className="card-title">Control Android</h2>
        <p role="status">{android.state.running ? 'Android pointer on. Use the floating panel to control your phone.' :
          android.state.enabled ? 'Accessibility enabled. Start a front camera session when ready.' : 'Open Accessibility and enable Riri hands-free controls. Then return here.'}</p>
        {!nativeOn && android.state.enabled && <Toggle label="Dwell on panel buttons" checked={android.dwell} onChange={android.setDwell}
          hint={`Rest on a panel button for ${(Math.max(1000, p.dwellMs) / 1000).toFixed(1)} s to select it.${android.dwell ? ' Move away to repeat.' : ''}`} />}
        {nativeOn ? <Button big kind="danger" icon="stop" onClick={android.stop}>{android.busy ? 'Cancel setup' : 'Stop Android pointer'}</Button> :
          android.state.enabled ? <Button big kind="primary" icon="cursor" onClick={() => android.start(p.gestureSize, p.holdMs, p.dwellMs)}>Start Android pointer</Button> :
            <Button big kind="primary" onClick={android.settings}>Open Accessibility settings</Button>}
        {android.state.enabled && !nativeOn && <Button onClick={android.settings}>Manage accessibility access</Button>}
        {(android.error || android.state.reason) && <Note kind="warn">{android.error || android.state.reason}</Note>}
        <p className="small muted">Hold still with a neutral expression. Move your head to aim, then hold a smile for {Math.max(500, p.holdMs)} ms. Choose Home, Back, recent apps or scroll. After Home, aim at an app and smile to open it on supported launchers.</p>
        <More title="Camera and phone access">
          <p>Android mode replaces the Riri pointer. It uses the front camera on this phone for up to ten minutes, even in other apps. It checks the foreground app name to restrict taps to the launcher. It does not read screen text, enter PINs or authorise payments.</p>
          <p>Use Centre to recalibrate or Move to reposition the panel. To finish, choose Stop on the panel, tap the camera notification or lock your phone. The camera also stops after 30 seconds without one visible face.</p>
        </More>
      </Card>}
      <Card>
        {android.available && <h2 className="card-title">Control Riri</h2>}
        <Big>{c.running ? (c.faceSeen ? 'Tracking your face' : 'Looking for your face…') : c.loading ? 'Starting…' : c.paused?'Paused · camera off':'Hands-free control is off'}</Big>
        {c.running && <video ref={preview} playsInline muted autoPlay aria-label="Mirrored front camera preview"
          className="mirror" style={{width:'100%',maxHeight:190,objectFit:'contain',borderRadius:18}}/>}
        {c.calibration && <>
          <h2 role="status" className="card-title">Step {c.calibration.index+1} of {c.calibration.count} · {c.calibration.prompt}</h2>
          <progress aria-label="Steady hold" max={1} value={c.calibration.progress}/>
          <p>{c.calibration.learned.length?'Learned '+c.calibration.learned.join(', ')+'. ':''}Actions are paused. Skip any uncomfortable movement.</p>
          <div className="button-row">
            <Button disabled={!c.calibration.index} onClick={skipFit}>Skip gesture</Button>
            <Button onClick={resetFit}>Cancel calibration</Button>
          </div>
        </>}
        {c.last && <p className="muted small center">Last action: {c.last}</p>}
        {c.running ? (
          <div className="button-row">
            <Button kind="danger" big icon="stop" onClick={stopControl}>Turn off</Button>
            <Button big onClick={pauseControl}>Pause pointer</Button>
            {!c.calibration && <Button icon="target" onClick={recalibrate}>Recalibrate</Button>}
          </div>
        ) : (
          <Button kind="primary" big icon="cursor" onClick={startLocal} disabled={c.loading || nativeOn}>{c.paused?'Resume pointer':'Turn on hands-free control'}</Button>
        )}
        {c.paused && <Button onClick={stopControl}>End session</Button>}
        {!c.calibration && !nativeOn && !c.loading && <>
          <Button icon="camera" onClick={personalise}>Calibrate my gestures</Button>
          <p className="muted small">Uses the front camera to learn your movement range. Applies inside Riri until you end this session. No video is saved.</p>
        </>}
        {c.fit && <>
          <p>Personal thresholds · {(['smile','brows','mouth'] as const).map(name=>
            name+' '+(c.fit?.thresholds[name]?Math.round(c.fit.thresholds[name]!*100)+'%':'default')).join(', ')}</p>
          <Button onClick={resetFit}>Reset personal thresholds</Button>
        </>}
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
        <Slider label="Default gesture size" value={p.gestureSize} min={0.15} max={0.85} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => updateProfile({ gestureSize: v })} />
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

      <Note>The Riri pointer works inside this app. {android.available ? 'For Home, Back and scrolling across apps, choose Control Android above.' : 'For phone controls, use Android Switch Access or Camera Switches.'}</Note>
    </Screen>
  );
}
