import { useEffect, useRef, useState } from 'react';
import { announce, feedback, onStopAll, Priority } from '../../core/feedback';
import { grabFrame, useCamera } from '../../core/camera';
import { recognize } from '../../core/ocr';
import { useProfile } from '../../core/profile';
import { canListen, isNative, listen, Listener, speak } from '../../core/speech';
import { useVoiceActions } from '../../core/voice';
import { Big, Button, Card, More, Note, Screen, Segmented, Toggle } from '../../ui/kit';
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
function loadNotes(): NoteLine[] { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { return []; } }

function fold(s: string) { return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' '); }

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

  useEffect(() => { referenceSigns().then(setRefs).catch(() => undefined); }, []);
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(notes.slice(-500))); } catch { /* ignore */ } }, [notes]);
  useEffect(() => onStopAll(() => { rec.current?.stop(); setOn(false); }), []);
  useEffect(() => () => { rec.current?.stop(); feedback.clear('class-name'); }, []);

  const add = (kind: NoteLine['kind'], text: string) => setNotes((n) => [...n, { at: Date.now(), kind, text }]);

  const toggle = () => {
    if (on) { rec.current?.stop(); setOn(false); return; }
    setError(''); setOn(true);
    const name = fold(p.wakeName).trim();
    rec.current = listen({
      continuous: true, lang,
      onText: (t, final) => {
        if (name && fold(t).split(/\s+/).includes(name.split(' ')[0])) {
          feedback.replace('class-name', [{ key: `class-name-${Date.now()}`, priority: Priority.WARNING, risk: 0.9, message: 'Your name was called', haptic: 'name' }]);
          setTimeout(() => feedback.clear('class-name'), 4000);
        }
        if (final) {
          add('teacher', t); setInterim('');
          const labels = phrasesInText(t, refs.map((r) => r.label));
          if (labels.length) setItems(labels.map((l) => ({ label: l, clip: refs.find((r) => r.label === l)!.examples[0] })));
        } else setInterim(t);
      },
      onError: (m) => { setError(m); setOn(false); }
    });
  };

  const readBoard = async () => {
    const v = cam.videoRef.current;
    if (!cam.running || !v) { await cam.start('environment'); return; }
    setBusy(true);
    try {
      const r = await recognize(grabFrame(v, 2200), 'eng+hin');
      const text = r.text.replace(/\n{2,}/g, '\n').trim();
      setBoard(text || 'No readable text found. Point at the board and hold still.');
      if (text) { add('board', text); speak(text, { force: true, interrupt: true }); } else announce('No readable text found.');
    } catch (e: any) { setError(String(e?.message ?? e)); }
    setBusy(false);
  };

  const save = async () => {
    const body = notes.map((n) => `[${new Date(n.at).toLocaleString()}] ${n.kind === 'board' ? 'BOARD' : 'Teacher'}: ${n.text}`).join('\n');
    const name = `class-notes-${new Date().toISOString().slice(0, 10)}.txt`;
    if (isNative) {
      try {
        const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem');
        const { Share } = await import('@capacitor/share');
        const res = await Filesystem.writeFile({ path: name, data: body, directory: Directory.Cache, encoding: Encoding.UTF8 });
        await Share.share({ title: 'Class notes', files: [res.uri] });
      } catch { /* cancelled */ }
      return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([body], { type: 'text/plain' }));
    a.download = name; a.click();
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
      {error && <Note kind="warn">{error}</Note>}
      <div className="button-row">
        <Button kind={on ? 'danger' : 'primary'} big icon={on ? 'stop' : 'mic'} onClick={toggle} disabled={!canListen()}>{on ? 'Stop captions' : 'Caption the teacher'}</Button>
        <Segmented label="Teacher's language" value={lang} onChange={setLang} options={[{ value: 'en-IN', label: 'English' }, { value: 'hi-IN', label: 'हिन्दी' }]} />
      </div>
      <Card>
        <h2 className="card-title">The board</h2>
        <div className="camera small-cam" hidden={!cam.running}><video ref={cam.videoRef} playsInline muted aria-hidden /></div>
        <Button icon="camera" onClick={readBoard} disabled={busy}>{busy ? 'Reading…' : cam.running ? 'Read the board aloud' : 'Point camera at the board'}</Button>
        {board && <Big>{board}</Big>}
      </Card>
      <Card>
        <Toggle label="Sign known words with the 3D avatar" checked={avatarOn} onChange={setAvatarOn} />
        <p className="muted small">{p.wakeName ? `If the teacher says “${p.wakeName}”, your phone vibrates and shows an alert.` : 'Add your name in Settings to get an alert when the teacher calls you.'}</p>
      </Card>
      <More title={`Class notes (${notes.length})`}>
        <ul className="list">
          {notes.slice(-30).reverse().map((n) => <li key={n.at} className="list-row"><span><strong>{n.kind === 'board' ? 'Board' : 'Teacher'}:</strong> {n.text}</span></li>)}
        </ul>
        <div className="button-row">
          <Button icon="share" onClick={save} disabled={!notes.length}>Save or share notes</Button>
          <Button kind="ghost" onClick={() => { if (confirm('Delete all class notes?')) setNotes([]); }} disabled={!notes.length}>Clear</Button>
        </div>
      </More>
    </Screen>
  );
}
