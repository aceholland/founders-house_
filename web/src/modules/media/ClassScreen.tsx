import { useEffect, useRef, useState } from 'react';
import { announce, feedback, onStopAll } from '../../core/feedback';
import { observe } from '../../core/context5';
import { CaptionGate } from '../sign/conversation';
import { practiceCard } from '../library/practice';
import { openNotebook } from '../notebook/handoff';
import { restricted } from '../notebook/threads';
import { useKeywordAlerts } from '../../core/keywords';
import { KeywordField } from '../../ui/KeywordField';
export { containsName } from '../../core/keywords';
import { grabFrame, useCamera } from '../../core/camera';
import { ownResource, type ResourceOwner } from '../../core/resources';
import { studyAnswer, studyOutline } from '../read/study';
import { WordPlayer } from './WordPlayer';
import { openBraille } from '../braille/tactile';
import { recognize, type OcrLang } from '../../core/ocr';
import { useProfile } from '../../core/profile';
import { canListen, listen, Listener, speak } from '../../core/speech';
import { useVoiceActions } from '../../core/voice';
import { Big, Button, Card, Field, More, Note, Screen, Segmented, Toggle } from '../../ui/kit';
import { useCaptionSigns, useVocabulary } from '../sign/vocabulary';
import { SignAvatar } from '../sign/SignAvatar';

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

export function ClassScreen() {
  const p = useProfile();
  const cam = useCamera('environment');
  const [lang, setLang] = useState(p.language);
  const [on, setOn] = useState(false);
  const [interim, setInterim] = useState('');
  const [notes, setNotes] = useState<NoteLine[]>(loadNotes);
  const [avatarOn, setAvatarOn] = useState(true);
  const {entries}=useVocabulary();
  const [signedText,setSignedText]=useState('');
  const items=useCaptionSigns(signedText,entries);
  const [review,setReview]=useState('');
  const [handwriting,setHandwriting]=useState(false);
  const [boardLang,setBoardLang]=useState<OcrLang>('eng+hin');
  const [ocrNote,setOcrNote]=useState('');
  const [question,setQuestion]=useState('');
  const [answer,setAnswer]=useState('');
  const [board, setBoard] = useState('');
  const [practiceBoard,setPracticeBoard]=useState(false);
  const [noteLimit,setNoteLimit]=useState(30);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const rec = useRef<Listener | null>(null);
  const words = useKeywordAlerts('class-name');
  const boardRead = useRef<ResourceOwner | null>(null);
  const [preview, setPreview] = useState(false);
  const [draft, setDraft] = useState('');
  const [selected, setSelected] = useState<number[]>([]);
  const [editing, setEditing] = useState<number | null>(null);
  const [edited, setEdited] = useState('');
  const [typed, setTyped] = useState('');
  const captions = useRef(new CaptionGate());
  const boardSeen = useRef('');
  useEffect(()=>{
    observe('hearing',on?'Class captions active':board?'Board reading available':'');
    return ()=>observe('hearing','');
  },[on,!!board]);

  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(notes.slice(-500))); } catch { /* ignore */ } }, [notes]);
  function endCaptions() {
    setInterim(''); setSignedText(''); setOn(false);
    words.clear();
  }
  function closePreview() {
    setPreview(false); setDraft(''); setEditing(null); setEdited('');
  }
  useEffect(() => onStopAll(() => {
    rec.current?.stop();
    endCaptions();
    setReview(''); setQuestion(''); setAnswer(''); setBoard(''); setOcrNote(''); setTyped('');
    captions.current.reset();boardSeen.current='';setPracticeBoard(false);setNoteLimit(30);
    closePreview();
    setSelected([]);
  }), []);
  useEffect(() => () => { rec.current?.stop(); }, []);

  const add = (kind: NoteLine['kind'], text: string) => setNotes(n => {
    const at = Math.max(Date.now(), (n[n.length - 1]?.at ?? 0) + 1);
    return [...n, { at, kind, text }].slice(-500);
  });

  const toggle = () => {
    if (on) { rec.current?.stop(); setOn(false); return; }
    captions.current.reset();
    setError(''); setOn(true);
    rec.current = listen({
      continuous: true, lang,
      onText: (t, final) => {
        if (final) {
          setInterim('');
          if(!captions.current.accept(t,performance.now()))return;
          words.check(t);
          add('teacher', t);
          setSignedText(t);
        } else setInterim(t);
      },
      onEnd: endCaptions,
      onError: (m) => { setError(m); setOn(false); }
    });
  };

  const readBoard = async (source:'touch'|'voice'|'sample'='touch') => {
    if(busy)return;
    const sample=source==='sample';
    const v = cam.videoRef.current;
    if(!sample&&!cam.running){
      const started=await cam.start('environment');
      if(!started||source==='touch')return;
    }
    if(!sample&&(!v?.srcObject||!v.videoWidth||v.readyState<2)){setError('Wait for a clear preview and try again.');return;}
    const op = boardRead.current = ownResource('read board', { exclusive: true });
    if (!op.active) return;
    const capturedStream = v?.srcObject;
    const controller=new AbortController();
    op.cleanup(() => {controller.abort();setBusy(false);});
    setError(''); setBusy(true);setPracticeBoard(false);setBoard('');setOcrNote('');
    try {
      const image=sample?practiceCard('class'):grabFrame(v!,2200);
      op.cleanup(()=>{image.width=image.height=0;});
      const r = await recognize(image, sample?'eng':boardLang, {
        engine:!sample&&handwriting ? 'handwriting':'print', signal:controller.signal
      });
      if(!op.active || (!sample&&(!capturedStream||v?.srcObject!==capturedStream)))return;
      const text = r.text.replace(/\n{2,}/g, '\n').trim();
      setOcrNote(r.note ?? '');
      setBoard(text || 'No readable text found. Point at the board and hold still.');
      if (text) {
        const key=text.normalize('NFC').replace(/\s+/g,' ');
        if(sample){setPracticeBoard(true);setOcrNote('Sample board. Check the reading before adding it to your notes.');}
        else if(boardSeen.current!==key){add('board', text);boardSeen.current=key;}
        else setOcrNote('Same board text. No duplicate note saved.');
        if(!feedback.current)void speak(text, { force: true, interrupt: true });
      } else announce('No readable text found.');
    } catch { if (op.active) setError('Reading failed. Retake the photo or type a note.'); }
    finally { op.release(); }
  };

  const lesson = (selected.length ? notes.filter(n=>selected.includes(n.at)) : notes).map(n=>n.text).join('\n');
  // A selected passage must never retain the previous passage's answer.
  useEffect(()=>{setAnswer('');},[lesson]);
  const canAsk=!!lesson.trim()&&lesson.length<=16000&&!restricted(lesson);
  function studyInNotebook(){
    if(!canAsk){announce('Select fewer notes and remove private details first.');return;}
    openNotebook(lesson);
  }
  const askClass = (query:string) => {
    if (!query.trim()) return;
    const response=studyAnswer(lesson,query);
    setQuestion(query); setAnswer(response); announce(response);
  };
  const explore = (text:string) => {
    if (!text) return;
    setReview(text.slice(0,8000));
    requestAnimationFrame(()=>document.getElementById('class-words')?.focus());
  };

  const save = () => {
    const reviewed = selected.length ? notes.filter(n => selected.includes(n.at)) : notes;
    setDraft(reviewed.map(n => n.text).join('\n'));
    setPreview(true);
  };

  useVoiceActions('Classroom', [
    { say: ['start captions', 'captions on', 'start'], run: () => { if (!on) toggle(); } },
    { say: ['stop captions', 'captions off'], run: () => { if (on) toggle(); } },
    { say: ['read the board', 'read board', 'board','read the board aloud'], run: () => void readBoard('voice') },
    { say: ['stop camera','stop board'], run: () => {boardRead.current?.release();cam.stop();} },
    { say: ['read sample board'], run: () => {if(!cam.running)void readBoard('sample');} },
    { say: ['select last note'], run: () => {
      const last=notes[notes.length-1];
      if(last){closePreview();setSelected([last.at]);announce('Last note selected.');}
    } },
    { say:['explore caption words'],run:()=>explore(recent[recent.length-1]?.text??'') },
    { say:['handwriting mode'],run:()=>setHandwriting(true) },
    { say:['print mode'],run:()=>setHandwriting(false) },
    { say:['ask class'],acceptsRest:true,run:askClass },
    { say:['open class notebook','study in notebook','नोटबुक में पढ़ो'],run:studyInNotebook },
    { say:['study last note'],run:()=>explore(notes[notes.length-1]?.text ?? '') },
    { say:['braille last note'],run:()=>{const last=notes[notes.length-1];if(last)openBraille(last.text);} },
    { say: ['save notes', 'share notes'], run: () => void save() },
    { say: ['read my notes', 'read notes'], run: () => {if(!feedback.current)void speak(notes.slice(-5).map((n) => n.text).join('. ') || 'No notes yet.', { force: true, interrupt: true });} }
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
        {avatarOn && signedText && <p className="muted small">{items.length
          ? 'Only matching signs are shown. Read the full caption for context.'
          : 'No matching signs for this caption.'}</p>}
      </Card>
      {(error || cam.error) && <Note kind="warn">{error || cam.error}</Note>}
      <Note>Ask permission before captioning a class. Say “stop all” to end. {p.offlineSpeech?'Speech recognition runs on this phone.':'Recognition may use an online service.'} The latest 500 notes are kept on this device. You can edit or clear them below.</Note>
      <div className="button-row">
        <Button kind={on ? 'danger' : 'primary'} big icon={on ? 'stop' : 'mic'} onClick={toggle} disabled={!canListen()}>{on ? 'Stop captions' : 'Caption the teacher'}</Button>
        <Segmented label="Teacher's language" value={lang} onChange={next => { if (on) rec.current?.stop(); setLang(next); }} options={[{ value: 'en-IN', label: 'English' }, { value: 'hi-IN', label: 'हिन्दी' }]} />
      </div>
      {recent.length>0 && <Button onClick={()=>explore(recent[recent.length-1].text)}>Explore caption words</Button>}
      {review && <Card><h2 id="class-words" tabIndex={-1} className="card-title">Study words</h2>
        <WordPlayer key={review} text={review} entries={entries} onClose={()=>setReview('')}/>
      </Card>}
      <Card>
        <h2 className="card-title">The board</h2>
        <Toggle label="Handwriting mode" hint="Experimental. Check names, numbers and equations." checked={handwriting} onChange={setHandwriting}/>
        <div className="field"><label htmlFor="board-lang">Board language</label>
          <select id="board-lang" value={boardLang} onChange={e=>setBoardLang(e.target.value as OcrLang)}>
            <option value="eng+hin">English + हिन्दी</option><option value="eng">English</option>
            <option value="hin">हिन्दी</option><option value="tam">தமிழ்</option><option value="tel">తెలుగు</option>
          </select>
        </div>
        <div className="camera small-cam" hidden={!cam.running}><video ref={cam.videoRef} playsInline muted aria-hidden /></div>
        <Button icon="camera" onClick={()=>void readBoard()} disabled={busy}>{busy ? 'Reading…' : cam.running ? 'Read the board aloud' : 'Point camera at the board'}</Button>
        {cam.running && <Button onClick={() => { boardRead.current?.release(); cam.stop(); }}>Stop camera</Button>}
        {!cam.running&&<Button onClick={()=>void readBoard('sample')} disabled={busy}>Read sample board</Button>}
        {ocrNote && <Note>{ocrNote}</Note>}
        {board && <Big>{board}</Big>}
        {practiceBoard&&board&&<Button onClick={()=>{
          if(boardSeen.current!==board){add('board',board);boardSeen.current=board;}
          setPracticeBoard(false);setOcrNote('Sample board added to class notes.');
        }}>Add sample to class notes</Button>}
      </Card>
      <Card>
        <Toggle label="Sign known words with the 3D avatar" checked={avatarOn} onChange={setAvatarOn} />
        <p className="muted small">{p.wakeName ? `If the teacher says “${p.wakeName}”, your phone vibrates and shows an alert.` : 'Add your name in Settings to get an alert when the teacher calls you.'}</p>
      </Card>
      <More title="Alert words"><KeywordField/></More>
      <Card>
        <Field label="Type a class note" value={typed} onChange={setTyped} />
        <Button onClick={() => { add('teacher', typed.trim()); setTyped(''); }} disabled={!typed.trim()}>Save note</Button>
      </Card>
      {lesson && <More title="Study selected notes">
        <p className="muted small">{selected.length?'Using selected notes.':'Using all class notes.'} Answers come from saved text. Check transcription errors against the original.</p>
        <ul>{studyOutline(lesson).map((line,i)=><li key={i}>{line}</li>)}</ul>
        <Field label="Ask about these notes" value={question} onChange={value=>{setQuestion(value);setAnswer('');}}/>
        <Button onClick={()=>askClass(question)} disabled={!question.trim()}>Find answer in notes</Button>
        {answer && <p role="status">{answer}</p>}
        <Button onClick={()=>explore(lesson)}>Explore notes in signs</Button>
        <Button onClick={studyInNotebook} disabled={!canAsk}>Open class notebook</Button>
        <p className="muted small">{canAsk?'This ends captioning and opens a temporary copy for offline questions.':'Select fewer notes and remove private details first.'}</p>
        <Button onClick={()=>openBraille(lesson)}>Read notes in Braille</Button>
        {lesson.length>8000 && <p className="muted small">The sign and Braille readers open the first 8,000 characters. Select fewer notes for later passages.</p>}
      </More>}
      <More title={`Class notes (${notes.length})`}>
        {selected.length>0&&<Button onClick={()=>{closePreview();setSelected([]);}}>Clear selection ({selected.length})</Button>}
        <ul className="list">
          {notes.slice(-noteLimit).reverse().map(n => <li key={n.at} className="list-row">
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
              <Button onClick={()=>explore(n.text)}>Study</Button>
              <Button onClick={() => { closePreview(); setEditing(n.at); setEdited(n.text); }}>Edit</Button>
            </>}
          </li>)}
        </ul>
        {notes.length>noteLimit&&<Button onClick={()=>setNoteLimit(n=>n+30)}>Show older notes</Button>}
        {preview && <div className="stack">
          <p>Private preview. Select text to copy. No notes are sent.</p>
          <textarea rows={6} readOnly aria-label="Private class notes" value={draft} />
          <Button onClick={closePreview}>Close preview</Button>
        </div>}
        <div className="button-row">
          <Button icon="share" onClick={save} disabled={!notes.length}>{selected.length ? 'Review selected' : 'Review all notes'}</Button>
          <Button kind="ghost" onClick={() => {
            if (!confirm('Delete all class notes?')) return;
            setNotes([]); setSelected([]); setReview(''); setAnswer(''); setQuestion(''); setSignedText(''); setBoard(''); setTyped(''); closePreview();
            captions.current.reset();boardSeen.current='';setOcrNote('');
          }} disabled={!notes.length}>Clear</Button>
        </div>
      </More>
    </Screen>
  );
}
