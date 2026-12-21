import { useEffect, useRef, useState } from 'react';
import { ownResource, type ResourceOwner } from '../../core/resources';
import { announce, onStopAll } from '../../core/feedback';
import { grabFrame } from '../../core/camera';
import { vibrate } from '../../core/haptics';
import { Icon } from '../../ui/Icon';
import { Big, Button, Field, More, Toggle } from '../../ui/kit';
import { ago } from '../scene/memory';
import { addPerson, allPeople, bestMatch, embedFace, enrollTemplate, MAX_PEOPLE, removePerson, usePeople } from './faces';
import { useVoiceActions } from '../../core/voice';

/** A short bounded wait that resolves on cancellation. */
function wait(owner: ResourceOwner) {
  return new Promise<void>(resolve => {
    const timer = setTimeout(resolve, 500);
    owner.cleanup(() => { clearTimeout(timer); resolve(); });
  });
}

export function KnownPeople({ video, running }: { video: React.RefObject<HTMLVideoElement | null>; running: boolean }) {
  const people = usePeople();
  const [name, setName] = useState('');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const operation = useRef<ResourceOwner | null>(null);
  const cancel = () => { operation.current?.release(); setConsent(false); setMsg(''); };

  useEffect(() => onStopAll(cancel), []);
  useEffect(() => {
    if (!running) cancel();
    return () => operation.current?.release();
  }, [running]);

  const scan = async (enroll: boolean) => {
    const v = video.current;
    const source = v?.srcObject;
    if (!v || !source || !running || busy || !consent || operation.current?.active) return;
    if (enroll ? (!name.trim() || people.length >= MAX_PEOPLE) : !people.length) return;
    const op = operation.current = ownResource('face check', { exclusive: true });
    if (!op.active) return;
    const valid = () => op.active && v.srcObject === source;
    const samples: number[][] = [];
    op.cleanup(() => {
      samples.forEach(sample => sample.fill(0));
      setBusy(false);
      setConsent(false);
    });
    setBusy(true);
    try {
      for (let i = 0; i < (enroll ? 3 : 1); i++) {
        if (!valid()) return;
        setMsg(enroll ? 'Hold still. Sample ' + (i + 1) + ' of 3.' : 'Comparing…');
        const sample = await embedFace(grabFrame(v, 1280));
        if (!valid()) return;
        if (!sample.ok) { setMsg(sample.reason); announce(sample.reason); return; }
        samples.push(sample.vector);
        if (enroll && i < 2) { vibrate([30]); await wait(op); }
      }
      if (!valid()) return;
      let result: string;
      if (enroll) {
        const template = enrollTemplate(samples);
        if (!template) result = 'The samples did not agree. Try again in even light.';
        else if (!addPerson(name, template)) result = 'Choose a unique name, or remove the earlier entry first.';
        else { result = name.trim() + ' added for this session.'; setName(''); }
      } else {
        const match = bestMatch(samples[0], allPeople());
        result = match ? 'This may be ' + match.person.name + '.' : 'I could not make a confident match.';
      }
      setMsg(result);
      announce(result, { haptic: 'social' });
    } catch { if (valid()) setMsg('A comparison is unavailable. Try again with the camera steady.'); }
    finally { op.release(); }
  };

  useVoiceActions('', [
    { say: ['who is this', 'who is that', 'who is in front', 'कौन है'], run: () => void scan(false) }
  ]);

  return (
    <More title={`Known people (${people.length})`}>
      <p className="muted small">Ask first. Include just one person in the frame. Three scans make a temporary template, deleted when you leave Faces or use Stop all.</p>
      <Field label="Name for a new temporary template" value={name} onChange={value => { cancel(); setName(value); }} placeholder="Ravi" />
      <Toggle label="They agreed to this scan" hint="Ask again before every comparison or enrolment." checked={consent}
        onChange={value => { cancel(); setConsent(value); }} />
      <div className="button-row">
        <Button kind="primary" icon="user" onClick={() => scan(false)} disabled={!running || busy || !consent || !people.length}>Who is this?</Button>
        <Button icon="plus" onClick={() => scan(true)} disabled={!running || busy || !name.trim() || !consent || people.length >= MAX_PEOPLE}>Add for this session</Button>
      </div>
      {busy && <Button onClick={cancel}>Cancel scan</Button>}
      {msg && <Big>{msg}</Big>}
      {people.length > 0 && (
        <ul className="list">
          {people.map((p) => (
            <li key={p.id} className="list-row"><span>{p.name} <span className="muted small">· saved {ago(p.enrolledAt)}</span></span>
              <button className="icon-btn" aria-label={`Forget ${p.name}`} onClick={() => { cancel(); removePerson(p.id); }}><Icon name="trash" size={20} /></button></li>
          ))}
        </ul>
      )}
    </More>
  );
}
