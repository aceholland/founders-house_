import { useEffect, useRef, useState } from 'react';
import { announce, feedback, onStopAll, Priority } from '../../core/feedback';
import { grabFrame, useCamera } from '../../core/camera';
import { ownResource, type ResourceOwner } from '../../core/resources';
import { recognize } from '../../core/ocr';
import { useProfile } from '../../core/profile';
import { canListen, listen, Listener, speak } from '../../core/speech';
import { useVoiceActions } from '../../core/voice';
import { Big, Button, Card, Field, More, Note, Screen, Segmented, Toggle } from '../../ui/kit';
import { referenceSigns } from '../sign/library';
import { AvatarItem, phrasesInText, SignAvatar } from '../sign/SignAvatar';
import type { ReferenceSign } from '../sign/signs';

/*
 * Classroom mode for students. Deaf students: the teacher's speech as live captions, known words
 * signed by the avatar, and a priority alert when the teacher calls their name. Blind students:
 * the board read aloud. Everyone: class notes saved on the phone. All alerts go through the
 * shared priority feedback engine, so being called by name outranks ordinary captions.
 */

interface NoteLine { at: number; kind: 'teacher' | 'board'; text: string }
const KEY = 'guide.classnotes.v1';
function loadNotes(): NoteLine[] {
  try {
    const values = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(values) ? values.filter(n => Number.isFinite(n?.at) && typeof n.text === 'string' &&
      (n.kind === 'teacher' || n.kind === 'board')).slice(-500) : [];
  } catch { return []; }
}

function fold(s: string) {
  return s.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
}
export function containsName(text: string, name: string) {
  const phrase = fold(name);
  return phrase.length >= 2 && (' ' + fold(text) + ' ').includes(' ' + phrase + ' ');
}

export function ClassScreen() {
  const p = useProfile();
  const cam = useCamera('environment');
  const [lang, setLang] = useState(p.language);
  const [on, setOn] = useState(false);
  const [interim, setInterim] = useState('');
  const [notes, setNotes] = useState<NoteLine[]>(loadNotes);
  const [avatarOn, setAvatarOn] = useState(true);
  const [refs, setRefs] = useState<ReferenceSign[]>([]);
  const [items, setItems] = useState<AvatarItem[]>([]);
  const [board, setBoard] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const rec = useRef<Listener | null>(null);
  const call = useRef<ResourceOwner | null>(null);
  const boardRead = useRef<ResourceOwner | null>(null);
  const [preview, setPreview] = useState(false);
  const [draft, setDraft] = useState('');
  const [selected, setSelected] = useState<number[]>([]);
  const [editing, setEditing] = useState<number | null>(null);
  const [edited, setEdited] = useState('');
  const [typed, setTyped] = useState('');

  useEffect(() => { referenceSigns().then(setRefs).catch(() => undefined); }, []);
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(notes.slice(-500))); } catch { /* ignore */ } }, [notes]);
  function endCaptions() {
    setInterim(''); setItems([]); setOn(false);
    call.current?.release();
    feedback.clear('class-name');
  }
  function closePreview() {
    setPreview(false); setDraft(''); setEditing(null); setEdited('');
  }
  useEffect(() => onStopAll(() => {
    rec.current?.stop();
    endCaptions();
    closePreview();
    setSelected([]);
  }), []);
  useEffect(() => () => { rec.current?.stop(); call.current?.release(); feedback.clear('class-name'); }, []);

  const add = (kind: NoteLine['kind'], text: string) => setNotes(n => {
    const at = Math.max(Date.now(), (n[n.length - 1]?.at ?? 0) + 1);
    return [...n, { at, kind, text }].slice(-500);
  });

  const toggle = () => {
    if (on) { rec.current?.stop(); setOn(false); return; }
    setError(''); setOn(true);
    const name = p.wakeName;
    rec.current = listen({
      continuous: true, lang,
      onText: (t, final) => {
        if (final && containsName(t, name)) {
          call.current?.release();
          const owner = call.current = ownResource('name alert');
          const timer = window.setTimeout(owner.release, 4000);
          owner.cleanup(() => { clearTimeout(timer); feedback.clear('class-name'); });
          if (owner.active) feedback.replace('class-name', [{ key: 'class-name', priority: Priority.WARNING,
            risk: 0.9, message: 'Your name was called', haptic: 'name' }]);
        }
        if (final) {
          add('teacher', t); setInterim('');
          const labels = phrasesInText(t, refs.map((r) => r.label));
          setItems(labels.map((l) => ({ label: l, clip: refs.find((r) => r.label === l)!.examples[0] })));
        } else setInterim(t);
      },
      onEnd: endCaptions,
      onError: (m) => { setError(m); setOn(false); }
    });
  };

  const readBoard = async () => {
    const v = cam.videoRef.current;
    if (!cam.running || !v) { await cam.start('environment'); return; }
    const op = boardRead.current = ownResource('read board', { exclusive: true });
    if (!op.active) return;
    const capturedStream = v.srcObject;
    op.cleanup(() => setBusy(false));
    setError(''); setBusy(true);
    try {
      const r = await recognize(grabFrame(v, 2200), 'eng+hin');
      if (!op.active || !capturedStream || v.srcObject !== capturedStream) return;
      const text = r.text.replace(/\n{2,}/g, '\n').trim();
      setBoard(text || 'No readable text found. Point at the board and hold still.');
      if (text) { add('board', text); speak(text, { force: true, interrupt: true }); } else announce('No readable text found.');
    } catch { if (op.active) setError('Reading failed. Retake the photo or type a note.'); }
    finally { op.release(); }
  };

  const save = () => {
    const reviewed = selected.length ? notes.filter(n => selected.includes(n.at)) : notes;
    setDraft(reviewed.map(n => n.text).join('\n'));
    setPreview(true);
  };

  useVoiceActions('Classroom', [
    { say: ['start captions', 'captions on', 'start'], run: () => { if (!on) toggle(); } },
    { say: ['stop captions', 'captions off'], run: () => { if (on) toggle(); } },
    { say: ['read the board', 'read board', 'board'], run: () => void readBoard() },
    { say: ['save notes', 'share notes'], run: () => void save() },
    { say: ['read my notes', 'read notes'], run: () => speak(notes.slice(-5).map((n) => n.text).join('. ') || 'No notes yet.', { force: true, interrupt: true }) }
  ]);

  const recent = notes.filter((n) => n.kind === 'teacher').slice(-4);

  return (
    <Screen title="Classroom" subtitle="Captions, signs and the board, for students" tone="hearing" icon="book">
      <Card className="caption-card">
        <div className="captions" aria-live="polite">
          {recent.map((n) => <p key={n.at} className="cap-old">{n.text}</p>)}
          <p className="cap-now">{interim || (on ? 'Listening to the teacher…' : 'Captions are off.')}</p>
        </div>
        {avatarOn && items.length > 0 && <SignAvatar items={items} height={220} />}
      </Card>
      {(error || cam.error) && <Note kind="warn">{error || cam.error}</Note>}
      <Note>Ask permission before captioning a class. The latest 500 notes are kept on this device. You can edit or clear them below.</Note>
      <div className="button-row">
        <Button kind={on ? 'danger' : 'primary'} big icon={on ? 'stop' : 'mic'} onClick={toggle} disabled={!canListen()}>{on ? 'Stop captions' : 'Caption the teacher'}</Button>
        <Segmented label="Teacher's language" value={lang} onChange={next => { if (on) rec.current?.stop(); setLang(next); }} options={[{ value: 'en-IN', label: 'English' }, { value: 'hi-IN', label: 'हिन्दी' }]} />
      </div>
      <Card>
        <h2 className="card-title">The board</h2>
        <div className="camera small-cam" hidden={!cam.running}><video ref={cam.videoRef} playsInline muted aria-hidden /></div>
        <Button icon="camera" onClick={readBoard} disabled={busy}>{busy ? 'Reading…' : cam.running ? 'Read the board aloud' : 'Point camera at the board'}</Button>
        {cam.running && <Button onClick={() => { boardRead.current?.release(); cam.stop(); }}>Stop camera</Button>}
        {board && <Big>{board}</Big>}
      </Card>
      <Card>
        <Toggle label="Sign known words with the 3D avatar" checked={avatarOn} onChange={setAvatarOn} />
        <p className="muted small">{p.wakeName ? `If the teacher says “${p.wakeName}”, your phone vibrates and shows an alert.` : 'Add your name in Settings to get an alert when the teacher calls you.'}</p>
      </Card>
      <Card>
        <Field label="Type a class note" value={typed} onChange={setTyped} />
        <Button onClick={() => { add('teacher', typed.trim()); setTyped(''); }} disabled={!typed.trim()}>Save note</Button>
      </Card>
      <More title={`Class notes (${notes.length})`}>
        <ul className="list">
          {notes.slice(-30).reverse().map(n => <li key={n.at} className="list-row">
            {editing === n.at ? <div className="stack">
              <Field label="Edit note" value={edited} onChange={setEdited} />
              <Button disabled={!edited.trim()} onClick={() => {
                setNotes(lines => lines.map(line => line.at === n.at ? { ...line, text: edited.trim() } : line));
                closePreview();
              }}>Save change</Button>
              <Button onClick={closePreview}>Cancel</Button>
            </div> : <>
              <label><input type="checkbox" checked={selected.includes(n.at)} onChange={e => {
                const checked = e.target.checked;
                setSelected(items => checked ? [...items, n.at] : items.filter(at => at !== n.at));
                closePreview();
              }} /> {n.kind === 'board' ? 'Board' : 'Class'} · {n.text}</label>
              <Button onClick={() => { closePreview(); setEditing(n.at); setEdited(n.text); }}>Edit</Button>
            </>}
          </li>)}
        </ul>
        {preview && <div className="stack">
          <p>Private preview. Select text to copy. No notes are sent.</p>
          <textarea rows={6} readOnly aria-label="Private class notes" value={draft} />
          <Button onClick={closePreview}>Close preview</Button>
        </div>}
        <div className="button-row">
          <Button icon="share" onClick={save} disabled={!notes.length}>{selected.length ? 'Review selected' : 'Review all notes'}</Button>
          <Button kind="ghost" onClick={() => {
            if (!confirm('Delete all class notes?')) return;
            setNotes([]); setSelected([]); setBoard(''); setTyped(''); closePreview();
          }} disabled={!notes.length}>Clear</Button>
        </div>
      </More>
    </Screen>
  );
}
