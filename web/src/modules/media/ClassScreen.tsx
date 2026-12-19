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
  const [listeningStatus, setListeningStatus] = useState('');
  const session = useRef(0);
  const [interim, setInterim] = useState('');
  const [notes, setNotes] = useState<NoteLine[]>(loadNotes);
  const [avatarOn, setAvatarOn] = useState(true);
  const [refs, setRefs] = useState<ReferenceSign[]>([]);
  const [items, setItems] = useState<AvatarItem[]>([]);
  const [board, setBoard] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const rec = useRef<Listener | null>(null);
  const nameTimer = useRef<ReturnType<typeof setTimeout>>();
  const lastNameAt = useRef(0);
  const signReferences = useRef(refs);
  signReferences.current = refs;

  useEffect(() => { referenceSigns().then(setRefs).catch(() => undefined); }, []);
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(notes.slice(-500))); } catch { /* ignore */ } }, [notes]);
  const stopCaptions = () => {
    session.current++;
    rec.current?.stop();
    rec.current = null;
    setListeningStatus('');
    setInterim('');
    setOn(false);
    clearTimeout(nameTimer.current);
    feedback.clear('class-name');
  };
  useEffect(() => {
    const remove = onStopAll(stopCaptions);
    return () => { remove(); stopCaptions(); };
  }, []);

  const add = (kind: NoteLine['kind'], text: string) => setNotes((n) => [...n, { at: Date.now(), kind, text }]);

  const toggle = () => {
    if (on) { stopCaptions(); return; }
    const current = ++session.current;
    setListeningStatus('Starting captions…');
    setError(''); setOn(true);
    const name = fold(p.wakeName).trim().replace(/\s+/g, ' ');
    lastNameAt.current = 0;
    rec.current = listen({
      continuous: true, lang,
      onStatus: (status) => { if (session.current === current) setListeningStatus(status); },
      onEnd: () => { if (session.current === current) { setOn(false); setInterim(''); setListeningStatus(''); } },
      onText: (t, final) => {
        if (session.current !== current) return;
        const heard = fold(t).trim().replace(/\s+/g, ' ');
        if (name && (' ' + heard + ' ').includes(' ' + name + ' ') && Date.now() - lastNameAt.current > 5000) {
          lastNameAt.current = Date.now();
          clearTimeout(nameTimer.current);
          feedback.replace('class-name', [{ key: `class-name-${Date.now()}`, priority: Priority.WARNING, risk: 0.9, message: 'Your name was called', haptic: 'name' }]);
          nameTimer.current = setTimeout(() => feedback.clear('class-name'), 4000);
        }
        if (final) {
          add('teacher', t); setInterim('');
          const signs = signReferences.current;
          const labels = phrasesInText(t, signs.map((r) => r.label));
          setItems(labels.map((l) => ({ label: l, clip: signs.find((r) => r.label === l)!.examples[0] })));
        } else setInterim(t);
      },
      onError: (m) => {
        if (session.current !== current) return;
        setError(m); setOn(false); setInterim(''); setListeningStatus('');
      }
    });
  };

  const readBoard = async () => {
    if (busy || cam.pending) return;
    if (!cam.running && !(await cam.start())) return;
    const v = cam.videoRef.current;
    if (!v?.srcObject) return;
    const stream = v.srcObject;
    setBusy(true);
    setBoard('');
    setError('');
    try {
      const r = await recognize(grabFrame(v, 2200), 'eng+hin');
      if (v.srcObject !== stream) return;
      const text = r.text.replace(/\n{2,}/g, '\n').trim();
      setBoard(text || 'No readable text found. Point at the board and hold still.');
      if (text) { add('board', text); speak(text, { interrupt: true }); } else announce('No readable text found.');
    } catch {
      if (v.srcObject === stream) {
        setError('Reading failed. Check offline files and try again.');
        announce('Reading failed. Check offline files and try again.');
      }
    } finally { setBusy(false); }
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
          <p className="cap-now">{interim || (on ? '' : 'Captions are off.')}</p>
        </div>
        {avatarOn && items.length > 0 && <SignAvatar items={items} height={220} />}
      </Card>
      {on && listeningStatus && <p role="status" className="muted small center">{listeningStatus}</p>}
      {error && <div role="alert"><Note kind="warn">{error}</Note></div>}
      {!canListen(lang) && <Note kind="warn">Offline captions for this language are unavailable here. Try English or scan the board.</Note>}
      <div className="button-row">
        <Button kind={on ? 'danger' : 'primary'} big icon={on ? 'stop' : 'mic'} onClick={toggle} disabled={!on && !canListen(lang)}>{on ? 'Stop captions' : 'Caption the teacher'}</Button>
        <Segmented label="Teacher's language" value={lang} onChange={(next) => {
          if (lang === next) return;
          stopCaptions(); setLang(next); setError('');
        }} options={[{ value: 'en-IN', label: 'English' }, { value: 'hi-IN', label: 'हिन्दी' }]} />
      </div>
      <Card>
        <h2 className="card-title">The board</h2>
        <div className="camera small-cam" hidden={!cam.running && !cam.pending}><video ref={cam.videoRef} playsInline muted aria-hidden /></div>
        {cam.error && <div role="alert"><Note kind="warn">{cam.error}</Note></div>}
        {cam.pending && <p role="status">{cam.pending}</p>}
        <div className="button-row">
          {!cam.pending && <Button icon="camera" onClick={readBoard} disabled={busy}>{busy ? 'Reading…' : cam.running ? 'Read again' : 'Scan the board'}</Button>}
          {(cam.running || cam.pending) && <Button icon="stop" kind="danger" onClick={cam.stop}>{cam.running ? 'Stop camera' : 'Cancel'}</Button>}
        </div>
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
