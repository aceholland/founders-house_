import { useEffect, useRef, useState } from 'react';
import { announce } from '../../core/feedback';
import { grabFrame } from '../../core/camera';
import { vibrate } from '../../core/haptics';
import { Icon } from '../../ui/Icon';
import { Big, Button, Field, More, Toggle } from '../../ui/kit';
import { ago } from '../scene/memory';
import { addPerson, allPeople, bestMatch, embedFace, enrollTemplate, MAX_PEOPLE, removePerson, usePeople } from './faces';
import { useVoiceActions } from '../../core/voice';

/* Face memory UI: consent-based enrolment, "Who is this?", optional quiet announcements. */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function KnownPeople({ video, running }: { video: React.RefObject<HTMLVideoElement | null>; running: boolean }) {
  const people = usePeople();
  const [name, setName] = useState('');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [auto, setAuto] = useState(false);
  const lastSaid = useRef<{ name: string; at: number }>({ name: '', at: 0 });

  const permission = useRef({ consent, name });
  permission.current = { consent, name };
  const processing = useRef(false);
  useEffect(() => {
    if (!running) { setBusy(false); setConsent(false); setMsg(''); }
  }, [running]);

  const identify = async (quiet = false) => {
    const v = video.current;
    if (!running || !v?.srcObject) { if (!quiet) announce('Start the camera first.'); return; }
    if (!allPeople().length) { if (!quiet) announce('No people saved yet.'); return; }
    if (processing.current) return;
    const stream = v.srcObject;
    processing.current = true;
    if (!quiet) { setBusy(true); setMsg('Checking this face…'); }
    try {
      const r = await embedFace(grabFrame(v, 1280));
      if (v.srcObject !== stream) return;
      if (!r.ok) { if (!quiet) { setMsg(r.reason); announce(r.reason); } return; }
      const m = bestMatch(r.vector, allPeople());
      if (m) {
        const text = `This may be ${m.person.name}.`;
        if (!quiet || lastSaid.current.name !== m.person.name || Date.now() - lastSaid.current.at > 20000) {
          lastSaid.current = { name: m.person.name, at: Date.now() };
          setMsg(`${text} (similarity ${Math.round(m.score * 100)}%)`);
          announce(text, { haptic: 'social' });
        }
      } else if (!quiet) {
        const t = allPeople().length ? 'I do not recognise this person.' : 'No one is saved yet.';
        setMsg(t); announce(t);
      }
    } catch {
      if (v.srcObject === stream) {
        setAuto(false);
        setMsg('Could not check this face. Check offline files and try again.');
        announce('Face matching unavailable.');
      }
    } finally { processing.current = false; if (!quiet) setBusy(false); }
  };

  // Optional quiet check every few seconds; announces only a confident, new match.
  useEffect(() => {
    if (!auto || !running || !people.length || busy) return;
    let stop = false;
    const loop = async () => { while (!stop) { await identify(true); await sleep(2500); } };
    void loop();
    return () => { stop = true; };
  }, [auto, running, people.length, busy]); // eslint-disable-line

  useVoiceActions('', [
    { say: ['who is this', 'who is that', 'who is in front', 'कौन है'], run: () => void identify(false) },
    { say: ['tell me who comes', 'announce people'], run: () => setAuto(true) }
  ]);

  const enroll = async () => {
    const v = video.current;
    if (!v?.srcObject || !running || !name.trim() || !consent) return;
    if (processing.current) { setMsg('Please wait for the current check to finish.'); return; }
    const stream = v.srcObject;
    const permitted = () => stream === v.srcObject && permission.current.consent && permission.current.name === name;
    processing.current = true;
    setBusy(true);
    const samples: number[][] = [];
    try {
      for (let i = 0; i < 6 && samples.length < 3; i++) {
        if (!permitted()) { setMsg('Face enrolment cancelled.'); return; }
        setMsg(`Hold still… sample ${samples.length + 1} of 3`);
        const r = await embedFace(grabFrame(v, 1280));
        if (!permitted()) { setMsg('Face enrolment cancelled.'); return; }
        if (r.ok) { samples.push(r.vector); vibrate([30]); } else setMsg(r.reason);
        await sleep(500);
      }
      if (!permitted()) { setMsg('Face enrolment cancelled.'); return; }
      const t = samples.length === 3 ? enrollTemplate(samples) : null;
      if (!t) { const m = 'The three samples did not agree. Ask the person to face the camera in even light and try again.'; setMsg(m); announce(m); return; }
      if (!addPerson(name.trim(), t)) {
        setMsg('Could not save this face. Check browser storage.');
        announce('Could not save this face. Check browser storage.');
        return;
      }
      const m = `Saved ${name.trim()}.`;
      setMsg(m); announce(m);
      setName(''); setConsent(false);
    } catch (e: any) { setMsg(`Face model error: ${e?.message ?? e}`); }
    finally { processing.current = false; setBusy(false); }
  };

  return (
    <More title={`Known people (${people.length})`}>
      <p className="muted small">Remember people you know, with their permission. The browser saves a name, date and 256 numbers per person on this device. Photos are discarded.</p>
      <div className="button-row">
        <Button kind="primary" icon="user" onClick={() => identify(false)} disabled={!running || busy || !people.length}>Who is this?</Button>
      </div>
      <Toggle label="Tell me when someone I saved is in view" hint="Quiet check every few seconds" checked={auto} onChange={setAuto} />
      {msg && <Big>{msg}</Big>}
      <Field label="Name of the person to save" value={name} onChange={setName} placeholder="Ravi" />
      <label className="row toggle">
        <span className="row-text"><span className="row-label">They agreed to be remembered</span><span className="row-hint">Required before saving anyone</span></span>
        <input type="checkbox" role="switch" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
        <span className="switch" aria-hidden />
      </label>
      <Button icon="plus" onClick={enroll} disabled={!running || busy || !name.trim() || !consent || people.length >= MAX_PEOPLE}>Save this face</Button>
      {people.length > 0 && (
        <ul className="list">
          {people.map((p) => (
            <li key={p.id} className="list-row"><span>{p.name} <span className="muted small">· saved {ago(p.enrolledAt)}</span></span>
              <button className="icon-btn" aria-label={`Forget ${p.name}`} onClick={() => {
                if (!removePerson(p.id)) setMsg('Unable to delete this person. Check browser storage.');
                else setMsg('Person removed.');
              }}><Icon name="trash" size={20} /></button></li>
          ))}
        </ul>
      )}
    </More>
  );
}
