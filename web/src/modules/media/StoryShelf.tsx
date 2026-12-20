import { storyExample } from '../library/practice';
import { useEffect, useRef, useState } from 'react';
import { onStopAll } from '../../core/feedback';
import { ownResource, type ResourceOwner } from '../../core/resources';
import { useVoiceActions } from '../../core/voice';
import { Button, Card, More, Note, Segmented } from '../../ui/kit';
import { useVocabulary } from '../sign/vocabulary';
import { MAX_STORY_TEXT, storyUnits } from '../sign/words';
import { stories, type ReadingLevel, type ReadingStory } from './stories';
import { WordPlayer } from './WordPlayer';

export function StoryShelf() {
  const {entries,ready} = useVocabulary();
  const [selected,setSelected] = useState(stories[0]);
  const [draft,setDraft] = useState('');
  const [error,setError] = useState('');
  const pending = useRef<ResourceOwner|null>(null);
  const file = useRef<HTMLInputElement>(null);
  const options = stories.filter(story=>story.level===selected.level);
  const choose = (story:ReadingStory) => {
    pending.current?.release();
    setError(''); setSelected(story);
  };
  const changeLevel = (level:ReadingLevel) => choose(stories.find(story=>story.level===level)!);
  const load = async (source:File) => {
    pending.current?.release();
    if (source.size > 4*MAX_STORY_TEXT) {setError('Choose a shorter text file.');return;}
    const owner = pending.current = ownResource('story import');
    try {
      const text = (await source.text()).trim();
      if (!owner.active) return;
      if (!storyUnits(text,[]).length) throw Error();
      setDraft(text); setError('');
    } catch { if (owner.active) setError('Choose a readable plain text file of up to 8,000 characters.'); }
    finally { owner.release(); }
  };
  useEffect(()=>{
    const off = onStopAll(()=>{ setDraft(''); setSelected(stories[0]); });
    return ()=>{ off(); pending.current?.release(); };
  },[]);
  useVoiceActions('Story library',[
    {say:['next story'],run:()=>choose(options[(options.indexOf(selected)+1)%options.length])},
    {say:['starting to read','short stories'],run:()=>changeLevel('short')},
    {say:['independent reading'],run:()=>changeLevel('independent')},
    ...stories.map(story=>({say:[story.title],run:()=>choose(story)}))
  ]);
  return <>
    <Card>
      <h2 className="card-title">Story library</h2>
      <Segmented label="Reading level" value={selected.level} onChange={changeLevel}
        options={[{value:'short',label:'Starting to read'},{value:'independent',label:'Independent reading'}]}/>
      <div className="field"><label htmlFor="read-story">Story</label>
        <select id="read-story" value={selected.title} onChange={event=>{
          const choice = options.find(s=>s.title===event.target.value); if(choice)choose(choice);
        }}>
          {!options.includes(selected) && <option>{selected.title}</option>}
          {options.map(story=><option key={story.title}>{story.title}</option>)}
        </select>
      </div>
    </Card>
    <Card>
      <h2 className="card-title">{selected.title}</h2>
      {ready ? <WordPlayer key={selected.text} text={selected.text} entries={entries} story/> : <p role="status">Loading saved signs…</p>}
    </Card>
    <More title="Read your own text">
      <p className="muted small">Choose a plain text file or paste up to 8,000 characters. The passage stays in this session.</p>
      <textarea className="textarea" rows={4} value={draft} aria-label="Story text" maxLength={MAX_STORY_TEXT}
        onChange={e=>{pending.current?.release();setDraft(e.target.value);setError('');}}/>
      <input hidden ref={file} type="file" accept=".txt,text/plain" onChange={e=>{
        const source=e.target.files?.[0]; if(source)void load(source); e.target.value='';
      }}/>
      {error && <p role="status">{error}</p>}
      <div className="button-row">
        <Button onClick={()=>file.current?.click()}>Choose text file</Button>
        {!draft.trim()&&<Button onClick={()=>{setError('');setDraft(storyExample);}}>Try a sample story</Button>}
        <Button kind="primary" onClick={()=>{
          const text=draft.trim();
          if(!storyUnits(text,[]).length){setError('Add readable words first.');return;}
          choose({title:'Your passage',text,level:selected.level});
        }}>Open this story</Button>
      </div>
    </More>
    <Note>Select a word for an isolated ISL example, your taught sign or Braille. Word order follows the printed story. ISL has its own grammar.</Note>
  </>;
}
