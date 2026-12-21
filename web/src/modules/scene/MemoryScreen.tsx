import { useEffect, useRef, useState } from 'react';
import { announce, onStopAll } from '../../core/feedback';
import { useRoute } from '../../core/nav';
import { canListen, listen, Listener } from '../../core/speech';
import { Icon } from '../../ui/Icon';
import { Big, Button, Card, Field, More, Note, Screen } from '../../ui/kit';
import { ago, answer, forget, forgetAll, remember, search, useMemories } from './memory';
import { useVoiceActions } from '../../core/voice';

export function MemoryScreen() {
  const { params } = useRoute();
  const memories = useMemories();
  const [query, setQuery] = useState(params.get('q') ?? '');
  const [reply, setReply] = useState('');
  const [place, setPlace] = useState('');
  const [note, setNote] = useState('');
  const [hearing, setHearing] = useState(false);
  const rec = useRef<Listener | null>(null);

  const ask = (q: string) => {
    if (!q.trim()) return;
    const a = answer(q);
    setReply(a);
    announce(a);
  };

  const incoming = params.get('q') ?? '';
  useEffect(() => {
    setQuery(incoming); setReply('');
    if (incoming) ask(incoming);
  }, [incoming]);
  useEffect(() => onStopAll(() => { rec.current?.stop(); setHearing(false); setReply(''); }), []);

  const voice = (target: 'query' | 'note') => {
    if (hearing) { rec.current?.stop(); return; }
    setHearing(true);
    rec.current = listen({
      onText: (t, final) => {
        if (target === 'query') setQuery(t); else setNote(t);
        if (final) { rec.current?.stop(); if (target === 'query') ask(t); }
      },
      onEnd: () => setHearing(false), onError: (m) => { setReply(m); setHearing(false); }
    });
  };

  const add = () => {
    if (!note.trim()) return;
    remember(place.trim(), note.trim(), []);
    announce('Saved.');
    setNote(''); setPlace('');
  };

  useVoiceActions('Remember', [
    { say: ['remember', 'save', 'note', 'याद रखो'], run: (rest) => { if (!rest) { announce('Say remember, then what to remember. For example: remember keys on the shelf.'); return; } remember('', rest, []); announce(`Saved: ${rest}.`); } },
    { say: ['where is', 'where are', 'where did i leave', 'where did i put', 'find my', 'कहाँ है'], run: (rest) => { setQuery(rest); ask(`where ${rest}`); } },
    { say: ['delete everything', 'forget everything'], run: () => {
      if (confirm('Delete every saved memory?')) { forgetAll(); setReply(''); announce('All memories deleted.'); }
    } }
  ]);

  const hits = query.trim() ? search(query) : [];

  return (
    <Screen title="Remember" subtitle="Ask where you left something" tone="visual" icon="memory">
      <Card>
        <form className="ask-row" onSubmit={(e) => { e.preventDefault(); ask(query); }}>
          <input value={query} onChange={(e) => { setQuery(e.target.value); setReply(''); }} placeholder="Where did I leave my keys?" aria-label="Question" />
          <button type="submit" className="icon-btn" aria-label="Ask question"><Icon name="chevron"/></button>
          {canListen() && <button type="button" className={`mic ${hearing ? 'on' : ''}`} onClick={() => voice('query')} aria-label="Ask by voice"><Icon name="mic" size={24} /></button>}
        </form>
        {reply && <Big>{reply}</Big>}
      </Card>

      <Card>
        <h2 className="card-title">Save a memory</h2>
        <Field label="What to remember" value={note} onChange={setNote} placeholder="Keys on the shelf by the door" />
        <Field label="Place (optional)" value={place} onChange={setPlace} placeholder="Hallway" />
        <div className="button-row">
          <Button kind="primary" icon="plus" onClick={add} disabled={!note.trim()}>Save</Button>
          {canListen() && <Button icon="mic" onClick={() => voice('note')}>Say it</Button>}
        </div>
        <p className="muted small">Tip: in Describe, “Remember this” also saves the objects the camera sees.</p>
      </Card>

      <More title={`Saved memories (${memories.length})`} open={!!hits.length}>
        {memories.length === 0 && <p className="muted">Nothing saved yet.</p>}
        <ul className="list">
          {(hits.length ? hits.map((h) => h.m) : memories).slice(0, 40).map((m) => (
            <li key={m.id} className="list-row">
              <div>
                <p className="row-label">{m.note}</p>
                <p className="muted small">{[m.place, m.objects.length ? `saw ${m.objects.join(', ')}` : '', ago(m.at)].filter(Boolean).join(' · ')}</p>
              </div>
              <button className="icon-btn" onClick={() => forget(m.id)} aria-label={`Delete ${m.note}`}><Icon name="trash" size={20} /></button>
            </li>
          ))}
        </ul>
        {memories.length > 0 && <Button kind="ghost" icon="trash" onClick={() => { if (confirm('Delete every saved memory?')) forgetAll(); }}>Delete all</Button>}
      </More>

      <Note>Only short text notes are kept on this phone. No photos or video are stored.</Note>
    </Screen>
  );
}
