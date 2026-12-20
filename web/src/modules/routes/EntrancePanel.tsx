import { useEffect, useRef, useState } from 'react';
import { onStopAll } from '../../core/feedback';
import { ownResource, type ResourceOwner } from '../../core/resources';
import { Button, Note } from '../../ui/kit';
import { practiceFile } from '../library/practice';
import { checkedNote, expired, noteLimit, readNote, signClues } from './entranceCard';

export function EntranceCard({ storageKey, place, hindi, practice=false }: { storageKey: string; place: string; hindi: boolean; practice?:boolean }) {
  const [saved, setSaved] = useState(() => practice?null:readNote(storageKey));
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [clues, setClues] = useState<string[]>([]);
  const owner = useRef<ResourceOwner | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);

  function close() {
    owner.current?.release();
    setEditing(false); setDraft(''); setClues([]); setMessage('');
  }
  useEffect(() => {
    const off = onStopAll(close);
    return () => { off(); owner.current?.release(); };
  }, []);

  async function inspect(file?: File|'sample') {
    if (!file || !editing || busy) return;
    const job = ownResource('entrance-photo', { exclusive: true });
    if (!job.active) return;
    owner.current = job;
    const abort = new AbortController();
    job.cleanup(() => { abort.abort(); setBusy(false); });
    setClues([]); setBusy(true); setMessage('Reading the sign on this device…');
    try {
      const [{ loadPhoto }, { recognize }] = await Promise.all([import('../library/photo'), import('../../core/ocr')]);
      if (!job.active) return;
      const source=file==='sample'?await practiceFile('school'):file;
      if(!job.active)return;
      const image = await loadPhoto(source);
      job.cleanup(() => { image.width = image.height = 0; });
      if (!job.active) return;
      const result = await recognize(image, hindi ? 'eng+hin' : 'eng', { signal: abort.signal });
      if (!job.active) return;
      const hints = signClues(result.text);
      setClues(hints);
      const confidence = result.confidence < 70 ? 'Low text confidence.' : 'Check the wording.';
      setMessage(hints.length ? 'Possible sign text. ' + confidence : 'No relevant sign text found. Access is unknown.');
    } catch {
      if (job.active) setMessage('Could not read the photo. Try a JPEG, PNG or WebP up to 16 MB.');
    } finally { job.release(); }
  }

  function save(remove = false) {
    const value = remove ? null : checkedNote(draft);
    if (!value && !remove) return;
    try {
      if(!practice){
        if (value) localStorage.setItem(storageKey, JSON.stringify(value));
        else localStorage.removeItem(storageKey);
      }
      close(); setSaved(value); setMessage(value ? practice?'Practice note added for this session.':'Entrance note saved on this device.' : 'Entrance note deleted.');
    } catch { setMessage('Could not update this note. Check device storage.'); }
  }

  return <>
    {saved && <Note kind={expired(saved) ? 'warn' : 'info'}>
      {expired(saved) ? 'Expired. Check again. ' : ''}Your note for {place} · {new Date(saved.checked).toLocaleDateString()}. {saved.note}
    </Note>}
    {!editing ? <div className="button-row">
      <Button icon="camera" onClick={() => { setDraft(saved?.note || ''); setEditing(true); setMessage(''); }}>
        {saved ? 'Edit entrance note' : 'Check entrance'}
      </Button>
      {saved && <Button icon="trash" onClick={() => { if (confirm('Delete this entrance note?')) save(true); }}>Delete note</Button>}
    </div> : <>
      <p><strong>{place}</strong> · Read a sign or write what you checked. A sign cannot confirm access or door width.</p>
      <p className="small muted">Riri reads {hindi ? 'English and Hindi' : 'English'} on this device. It keeps no photo. {practice?'Practice notes are temporary.':'Only your confirmed note stays here and expires after 30 days.'}</p>
      <input ref={input} hidden type="file" accept="image/jpeg,image/png,image/webp" onChange={e => {
        const file = e.currentTarget.files?.[0]; e.currentTarget.value = ''; void inspect(file);
      }}/>
      {practice&&<Button disabled={busy} onClick={()=>void inspect('sample')}>Read sample entrance sign</Button>}
      <Button disabled={busy} icon="camera" onClick={() => input.current?.click()}>Choose entrance photo</Button>
      {clues.map(line => <Button key={line} label={'Review sign text ' + line} onClick={() => {
        setDraft(line); editor.current?.focus();
      }} disabled={!!draft.trim()}>Use “{line}”</Button>)}
      <div className="field">
        <label htmlFor="entrance-note">Entrance note</label>
        <textarea ref={editor} id="entrance-note" placeholder="Which entrance? Ramp, lift or steps?" value={draft}
          maxLength={noteLimit} rows={3} onChange={e => setDraft(e.target.value)} />
      </div>
      <div className="button-row">
        <Button kind="primary" disabled={busy || !draft.trim()} onClick={() => save()}>Confirm and save</Button>
        <Button onClick={close}>Cancel check</Button>
      </div>
    </>}
    {message && <p role="status">{message}</p>}
  </>;
}
