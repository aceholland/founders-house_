import { useEffect, useRef, useState } from 'react';
import { ownResource, type ResourceOwner } from '../../core/resources';
import { feedback, onStopAll } from '../../core/feedback';
import { speak, stopSpeaking } from '../../core/speech';
import { compareOnce, enrollProtected, forgetProtected, hasFaceVault, protectedPeople, revokeProtected, type ProtectedPerson } from './faceVault';
import { grabFrame } from '../../core/camera';
import { vibrate } from '../../core/haptics';
import { Icon } from '../../ui/Icon';
import { Big, Button, Field, More, Toggle } from '../../ui/kit';
import { ago } from '../scene/memory';
import { addPerson, clearPeople, embedFace, enrollTemplate, MAX_PEOPLE, removePerson, usePeople } from './faces';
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
  const vault = hasFaceVault();
  const [saved, setSaved] = useState<ProtectedPerson[] | null>(null);
  const [name, setName] = useState('');
  const [consent, setConsent] = useState(false);
  const [keep, setKeep] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const operation = useRef<ResourceOwner | null>(null);
  const revision = useRef(0);

  const cancel = () => {
    revision.current++;
    operation.current?.release();
    setConsent(false);
    setKeep(false);
    setMsg('');
  };
  const report = (text: string) => {
    setMsg(text);
    // Do not add names to the shared repeat/history log.
    if (!feedback.current) void speak(text, {interrupt: true});
  };
  useEffect(() => {
    const off = onStopAll(() => { cancel(); clearPeople(); setSaved(null); setName(''); });
    return () => { revision.current++; off(); operation.current?.release(); clearPeople(); };
  }, []);
  useEffect(() => { if (!running) cancel(); }, [running]);

  async function manage(action: 'show' | 'remove' | 'revoke', id = '') {
    if (!vault || busy) return;
    if (action === 'revoke' && !confirm('Revoke permission and delete all protected face templates from this device?')) return;
    cancel();
    const current = revision.current;
    if (!feedback.current) stopSpeaking();
    try {
      if (action === 'remove') await forgetProtected(id);
      if (action === 'revoke') await revokeProtected();
      if (revision.current !== current) return;
      const records = await protectedPeople();
      if (revision.current !== current) return;
      setSaved(records);
      if (action !== 'show') report(action === 'revoke' ? 'Protected people removed and consent revoked.' : 'Person removed.');
    } catch {
      if (revision.current === current) report('Could not verify protected storage. Check this device before relying on changes.');
    }
  }

  async function scan(enroll: boolean) {
    const v = video.current;
    const source = v?.srcObject;
    if (!v || !source || !running || busy || !consent || operation.current?.active) return;
    const label = name.trim();
    if (enroll && (!label || label.length > 40 || /[\p{C}\p{N}@]/u.test(label))) {
      report('Use a short name or nickname without numbers or addresses.');
      return;
    }
    const op = operation.current = ownResource('face check', { exclusive: true });
    if (!op.active) return;
    const valid = () => op.active && v.srcObject === source;
    const samples: number[][] = [];
    op.cleanup(() => {
      samples.forEach(sample => sample.fill(0));
      setBusy(false); setConsent(false); setKeep(false);
    });
    setBusy(true);
    try {
      for (let i = 0; i < (enroll ? 3 : 1); i++) {
        if (!valid()) return;
        setMsg(enroll ? 'Hold still. Sample ' + (i + 1) + ' of 3.' : 'Comparing…');
        const frame = grabFrame(v, 1280);
        op.cleanup(() => { frame.width = 0; });
        const sample = await embedFace(frame);
        frame.width = 0;
        if (!valid()) { if (sample.ok) sample.vector.fill(0); return; }
        if (!sample.ok) return report(sample.reason);
        samples.push(sample.vector);
        if (enroll && i < 2) { vibrate([30]); await wait(op); }
      }
      if (!valid()) return;
      if (!enroll) {
        const result = await compareOnce(samples[0], consent, vault);
        if (valid()) report(result);
        return;
      }
      const template = enrollTemplate(samples);
      if (!template) return report('The samples did not agree. Try again in even light.');
      op.cleanup(() => template.fill(0));
      if (keep) {
        if (!vault) return report('This device does not support protected storage.');
        const { id } = await enrollProtected(label, template, keep && consent);
        // If Stop won the race with native persistence, undo this enrolment.
        if (!valid()) { await forgetProtected(id); return; }
        setSaved(null);
        report('Protected template saved on this device. You can remove it under Manage saved people.');
      } else if (people.length >= MAX_PEOPLE || !addPerson(label, template)) {
        return report('Use a different name, or remove an existing person first.');
      } else report('Added for this session.');
      setName('');
    } catch {
      if (valid()) report('Could not complete the request. Check the lighting, name and available storage.');
    } finally { op.release(); }
  }

  useVoiceActions('', [
    { say: ['who is this', 'who is that', 'who is in front', 'कौन है'], run: () => {
      if (consent) void scan(false); else report('Ask the person first and turn on permission for this scan.');
    } }
  ]);

  return (
    <More title="Known people">
      <p>Include one consenting person. Three scans make a face template. No photo is saved. A match is a suggestion and cannot verify identity.</p>
      <Field label="Name or nickname for enrolment" value={name} onChange={value => { cancel(); setName(value); }} placeholder="Ravi" />
      <Toggle label="They agreed to this scan" hint="Ask before each enrolment or comparison with enrolled people." checked={consent}
        onChange={value => { cancel(); setConsent(value); }} />
      {vault && <Toggle label="They also agreed to save their face on this device"
        hint="Stores their name and biometric template encrypted on this Android device until removed. Without this permission, enrolment lasts only for this session."
        checked={keep} onChange={value => { if (!busy && consent && name.trim()) setKeep(value); else report('Enter a name and confirm permission for the scan first.'); }} />}
      {!vault && <p className="small muted">Only temporary enrolment is available here. Stop all or leaving this screen clears it.</p>}
      <div className="button-row">
        <Button kind="primary" icon="user" onClick={() => scan(false)} disabled={!running || busy || !consent || keep || (!people.length && !vault)}>Who is this?</Button>
        <Button icon="plus" onClick={() => scan(true)} disabled={!running || busy || !name.trim() || !consent || (!keep && people.length >= MAX_PEOPLE)}>{keep ? 'Enrol and save on device' : 'Add for this session'}</Button>
      </div>
      {busy && <Button onClick={cancel}>Cancel scan</Button>}
      {msg && <Big>{msg}</Big>}
      {vault && <div className="button-row">
        <Button onClick={() => saved ? setSaved(null) : void manage('show')} disabled={busy}>{saved ? 'Hide saved people' : 'Manage saved people'}</Button>
        <Button onClick={() => manage('revoke')} disabled={busy}>Revoke and erase all saved faces</Button>
      </div>}
      {saved?.length === 0 && <p>No protected people on this device.</p>}
      {(people.length > 0 || !!saved?.length) && <ul className="list">
        {[...people, ...(saved ?? [])].map(person => {
          const temporary = 'vector' in person;
          return <li key={person.id} className="list-row">
            <span>{person.name} <span className="muted small">· {temporary ? 'Session' : 'On device'} · {ago(person.enrolledAt)}</span></span>
            <button className="icon-btn" aria-label={'Forget ' + person.name} disabled={busy} onClick={() => {
              if (temporary) { cancel(); removePerson(person.id); report('Temporary template removed.'); }
              else void manage('remove', person.id);
            }}><Icon name="trash" size={20} /></button>
          </li>;
        })}
      </ul>}
    </More>
  );
}
