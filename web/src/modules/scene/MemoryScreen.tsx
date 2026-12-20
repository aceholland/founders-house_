import { useEffect, useMemo, useRef, useState } from 'react';
import { announce, feedback, onStopAll } from '../../core/feedback';
import { useRoute } from '../../core/nav';
import { isRehearsal } from '../../core/rehearsal';
import { liveActions } from '../../core/assistant';
import { canListen, listen, Listener, speak, stopSpeaking } from '../../core/speech';
import { useVoiceActions } from '../../core/voice';
import { Icon } from '../../ui/Icon';
import { Big, Button, Card, Field, More, Note, Screen, Toggle } from '../../ui/kit';
import {
  ago, forget, forgetAll, forgetObservations, isSensitiveMemory, linksFor, recall, similarMemory, remember, rememberSpoken,
  reviseMemory, search, setObservationMemory, useMemories, useObservationMemory, type Memory, type MemoryResult
} from './memory';

function provenance(m: Memory) {
  if (m.source === 'camera') return 'Camera observation · saved by you';
  if (m.source === 'observation') return 'Camera observation · automatic';
  if (m.source === 'legacy') return 'Earlier saved text';
  return 'Your note';
}

export function MemoryScreen() {
  const incoming = useRoute().params.get('q') ?? '';
  const memories = useMemories();
  const automatic = useObservationMemory();
  const [query, setQuery] = useState('');
  const [asked, setAsked] = useState('');
  const [message, setMessage] = useState('');
  const [place, setPlace] = useState('');
  const [note, setNote] = useState('');
  const [editing, setEditing] = useState('');
  const [hearing, setHearing] = useState<'query' | 'note' | null>(null);
  const [limit, setLimit] = useState(20);
  const rec = useRef<Listener | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const turn = useRef(0);

  // Answers are derived from the current graph. A deleted link must never
  // survive in a stale rendered answer or a spoken alert history.
  const [related,setRelated]=useState<Awaited<ReturnType<typeof similarMemory>>>(null);
  const result = useMemo(() => related && related.ids.every(id=>memories.some(m=>m.id===id))
    ? related : asked ? recall(asked) : null, [asked, memories,related]);
  async function findRelated(){
    stopListening();resetAnswer();
    if(!query.trim()||isSensitiveMemory(query))return;
    const id=turn.current;
    const match=await similarMemory(query);
    if(id!==turn.current || document.hidden)return;
    if(!match){report('No clear related memory found among the 24 latest records.');return;}
    setRelated(match);
    if(!feedback.current)void speak(match.message,{interrupt:true});
  }
  const shown = useMemo(() => {
    if (!query.trim()) return memories;
    const hits = search(query).map(hit => hit.m);
    const supporting = result?.ids.flatMap(id => memories.filter(m => m.id === id)) ?? [];
    return [...new Set([...supporting, ...hits])];
  }, [query, memories, result]);
  const stopListening = () => {
    turn.current++;
    rec.current?.stop();
    rec.current = null;
    setHearing(null);
  };
  function resetForm() {
    setPlace(''); setNote(''); setEditing('');
  }
  function resetAnswer() {
    turn.current++;setRelated(null);
    setAsked(''); setMessage(''); setLimit(20);
    if (!feedback.current) stopSpeaking();
  }
  function report(text: string) {
    setMessage(text);
    announce(text);
  }
  function ask(value: string) {
    const question = value.trim();
    if (!question) return;
    stopListening(); resetAnswer();
    const reply = recall(question);
    if (isSensitiveMemory(question)) { setQuery(''); report(reply.message); return; }
    setQuery(question); setAsked(question);
    if (!feedback.current) void speak(reply.message, {interrupt: true});
  }
  function complete(result: MemoryResult) {
    if (result.ok) { resetForm(); setQuery(''); resetAnswer(); }
    report(result.message);
  }

  useEffect(() => {
    if (incoming && /^(?:remember|save|note|याद रखो)\s/i.test(incoming)) {
      // A deep link is never permission to write anything.
      if (!isSensitiveMemory(incoming)) setNote(incoming.replace(/^(?:remember|save|note|याद रखो)\s+/i, ''));
      report('Review the note before saving.');
    } else if (incoming) ask(incoming);
  }, [incoming]);
  useEffect(() => {
    const off = onStopAll(() => {
      stopListening(); resetForm(); setAsked(''); setRelated(null); setQuery(''); setMessage(''); setObservationMemory(false);
    });
    return () => { off(); turn.current++; rec.current?.stop(); };
  }, []);

  function voice(target: 'query' | 'note') {
    stopListening();
    if (hearing) return;
    setHearing(target);
    const current = turn.current;
    rec.current = listen({
      onText: (text, final) => {
        if (turn.current !== current || !final) return;
        stopListening();
        if (isSensitiveMemory(text)) return report('Keep payment and personal identifiers out of memories.');
        if (target === 'note') setNote(text.replace(/^(?:remember(?: that)?|save|note|याद रखो)\s+/i, ''));
        else ask(text);
      },
      onEnd: () => { if (turn.current === current) setHearing(null); },
      onError: text => { if (turn.current === current) { setMessage(text); setHearing(null); } }
    });
  }
  function remove(id: string) {
    stopListening(); resetAnswer();
    if (editing === id || !id) resetForm();
    const ok = id ? forget(id) : forgetAll();
    if (!id) setQuery('');
    report(ok ? (id ? 'Memory deleted.' : 'All memories deleted.') : 'Could not delete. Check device storage.');
  }
  function removeAll() {
    if (confirm('Delete every saved note and observation on this device?')) remove('');
  }
  const save = () => {
    stopListening();
    complete(editing ? reviseMemory(editing, note, place) : remember(place, note));
  };

  useVoiceActions('Remember', [
    { say: ['find related memories','similar memories'],run:()=>void findRelated() },
    { say: ['save memory'], run: () => { if (note.trim()) save(); else announce('Enter a note first.'); } },
    { say: ['remember', 'save', 'save a note', 'note', 'याद रखो'], acceptsRest: true, run: rest => complete(rememberSpoken(rest)) },
    { say: ['where is', "where's", 'where are', 'where did i leave', 'where did i put', 'where did i keep', 'where did i last see', 'find my', 'कहाँ है'], acceptsRest: true, run: rest => ask('where ' + rest) },
    { say: ['where did you see','where did you last see','last sighting of'], acceptsRest:true, run:r=>ask('where did you see '+r) },
    { say: ['what was on','what is on','what is inside','what was inside','what was in','what is in'], acceptsRest:true,run:r=>ask('what was in '+r) },
    { say: ['history of','show history of'], acceptsRest:true,run:r=>ask('history of '+r) },
    { say: ['delete everything', 'forget everything'], run: removeAll }
  ]);
  return (
    <Screen title="Remember" subtitle="Ask about saved objects, places and times" tone="visual" icon="memory">
      <Card>
        <form className="ask-row" onSubmit={e => { e.preventDefault(); ask(query); }}>
          <input autoComplete="off" value={query} onChange={e => { setQuery(e.target.value); resetAnswer(); }} placeholder="Where are my keys?" aria-label="Question" />
          <button type="submit" className="icon-btn" aria-label="Ask question"><Icon name="chevron"/></button>
          {canListen() && <button type="button" className={'mic' + (hearing === 'query' ? ' on' : '')} onClick={() => voice('query')} aria-label="Ask by voice"><Icon name="mic" size={24} /></button>}
        </form>
        {result && <Big>{result.message}</Big>}
        {liveActions()&&query.trim()&&!isSensitiveMemory(query)&&<Button onClick={()=>void findRelated()}>Find related memories</Button>}
        {query && <Button kind="ghost" onClick={() => { setQuery(''); resetAnswer(); }}>Clear search</Button>}
        <p className="muted small">Try “What was in the kitchen?” or “Where were my keys before?”</p>
      </Card>
      <Card>
        <form ref={form} className="stack" onSubmit={e => { e.preventDefault(); save(); }} autoComplete="off">
          <h2 className="card-title">{editing ? 'Correct your note' : 'Save a memory'}</h2>
          <Field label="What to remember" value={note} onChange={setNote} placeholder="Keys in my bag" />
          <Field label="Place (optional)" value={place} onChange={setPlace} placeholder="Hallway" />
          <div className="button-row">
            <Button type="submit" kind="primary" icon="plus" disabled={!note.trim()}>{editing ? 'Save changes' : 'Save'}</Button>
            {canListen() && <Button icon="mic" onClick={() => voice('note')}>{hearing === 'note' ? 'Stop listening' : 'Say it'}</Button>}
            {editing && <Button onClick={resetForm}>Cancel edit</Button>}
          </div>
        </form>
        {message && <p role="status">{message}</p>}
      </Card>
      <More title={'Saved memories (' + memories.length + ')'} open={!!query.trim()}>
        {!shown.length && <p className="muted">{query.trim() ? 'No matching notes.' : 'Nothing saved yet.'}</p>}
        <ul className="list">
          {shown.slice(0,limit).map(m => {
            const links = linksFor(m).filter(link => link.place);
            return (
              <li key={m.id} className="list-row" style={{alignItems:'flex-start', flexWrap:'wrap'}}>
                <div style={{minWidth:0, flex:'1 1 170px'}}>
                  <p className="row-label">{m.note}</p>
                  <p className="muted small">{[provenance(m), m.place, ago(m.at), new Date(m.at).toLocaleString()].filter(Boolean).join(' · ')}</p>
                  {!!m.objects.length && m.source === 'note' && <p className="small">Detected in that frame · {m.objects.join(', ')}</p>}
                  {!!links.length && <p className="small">{links.slice(0,4).map(l => [l.object,l.relation,l.place].join(' ')).join(' · ')}</p>}
                </div>
                {m.source !== 'camera' && m.source !== 'observation' && <button type="button" className="icon-btn" aria-label={'Edit ' + m.note} onClick={() => {
                  stopListening(); resetAnswer(); setEditing(m.id); setNote(m.note); setPlace(m.place);
                  form.current?.querySelector('input')?.focus();
                }}>Edit</button>}
                <button type="button" className="icon-btn" onClick={() => remove(m.id)} aria-label={'Delete ' + m.note}><Icon name="trash" size={20} /></button>
              </li>
            );
          })}
        </ul>
        {limit < shown.length && <Button onClick={() => setLimit(limit + 20)}>Show more</Button>}
        {!!memories.length && <Button kind="ghost" icon="trash" onClick={removeAll}>Delete all</Button>}
      </More>
      <Card>
        <Toggle label="Remember recurring objects this session" checked={automatic} onChange={setObservationMemory}
          hint={isRehearsal()?'Sample sightings disappear on exit.':'When the camera is running, keep up to 30 recent object detections on this device. Stop all turns this off.'} />
        {memories.some(m => m.source === 'observation') && <Button icon="trash" onClick={() => {
          if (!confirm('Delete automatic observations and stop collecting them?')) return;
          resetAnswer();
          report(forgetObservations() ? 'Automatic observations removed.' : 'Could not remove observations.');
        }}>Delete automatic observations</Button>}
      </Card>
      <Note>{isRehearsal()?'Practice memories are separate and disappear when you exit practice.':'Only short text and object labels are saved locally. No images, recordings or face identities. Anyone with access to this app can read these notes.'}</Note>
    </Screen>
  );
}
