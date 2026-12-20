import {useEffect,useRef,useState} from 'react';
import {feedback,onStopAll,Priority,useCaption} from '../../core/feedback';
import {useProfile} from '../../core/profile';
import {speak,stopSpeaking} from '../../core/speech';
import {useVoiceActions} from '../../core/voice';
import {Button,Card,Field,More,Note,Screen,Segmented} from '../../ui/kit';
import {openBraille} from '../braille/tactile';
import {studyAnswer,studyOutline,studyPassages} from '../read/study';
import {extract} from './qa';
import {takeSource} from './handoff';
import {followUp,loadThreads,restricted,sample,sampleQuestion,saveThreads,Thread,Turn} from './threads';

export default function Notebook(){
  const [source,setSource]=useState(''),[question,setQuestion]=useState(''),[title,setTitle]=useState('');
  const [days,setDays]=useState<'1'|'7'|'30'>('7');
  const [threads,setThreads]=useState<Thread[]>(loadThreads),[turns,setTurns]=useState<Turn[]>([]);
  const [id,setId]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
  const pending=useRef<AbortController|null>(null);
  const current=turns[turns.length-1];
  const profile=useProfile(),{event}=useCaption();
  const danger=event?.priority===Priority.DANGER;
  const privateText=restricted(source+' '+question);
  function halt(){
    pending.current?.abort();pending.current=null;setBusy(false);
    if(!feedback.current)stopSpeaking();
  }
  function speakText(text:string,explicit=false){
    if(text&&!feedback.current&&(profile.speech||explicit))void speak(text,{force:explicit,interrupt:true});
  }
  function report(s:string){setNotice(s);speakText(s);}
  function change(text:string){
    halt();setSource(text.slice(0,16000));setTurns([]);setNotice('');setQuestion('');setTitle('');setId('');
  }
  function update(rows:Thread[]){
    const saved=saveThreads(rows);
    if(!saved){report('Storage unavailable. Your change was not saved.');return false;}
    setThreads(saved);return true;
  }
  useEffect(()=>{
    const start=window.setTimeout(()=>{const text=takeSource();if(text)change(text);},0);
    const off=onStopAll(()=>change(''));
    return ()=>{clearTimeout(start);off();pending.current?.abort();};
  },[]);
  useEffect(()=>{if(danger)halt();},[danger]);
  useEffect(()=>{
    const until=Math.min(...threads.map(t=>t.until));
    if(!Number.isFinite(until))return;
    const timer=setTimeout(()=>{
      if(threads.some(t=>t.id===id&&Date.now()>=t.until))change('');
      setThreads(loadThreads());
    },Math.max(50,Math.min(2147483600,until-Date.now()+1)));
    return ()=>clearTimeout(timer);
  },[threads,id]);
  function save(){
    if(!title.trim()||!source.trim()||privateText||restricted(title)||busy)return;
    if(!id&&threads.length>=12){report('Remove one of the twelve notebooks first.');return;}
    const now=Date.now(),next={id:id||crypto.randomUUID(),title:title.trim(),source,turns,updated:now,until:now+Number(days)*86400000};
    const candidate=safe(next);
    if(!candidate){report('Remove sensitive text before saving.');return;}
    const saved=saveThreads([next,...threads.filter(t=>t.id!==id)]);
    if(!saved?.some(row=>row.id===next.id)){report('This notebook could not be saved. Check the text and available storage.');return;}
    setThreads(saved);setId(next.id);report('Saved on this phone for '+days+(days==='1'?' day.':' days.'));
  }
  function safe(t:Thread){return !restricted(t.source+t.title)&&t.turns.every(v=>!restricted(v.question+v.answer+v.passage));}
  function resume(t:Thread){
    if(t.until<=Date.now())return;
    change(t.source);setId(t.id);setTitle(t.title);setTurns(t.turns);
    setDays(String(Math.round((t.until-t.updated)/86400000)) as '1'|'7'|'30');
    report('Opened '+t.title+'. Ask a follow-up or start a new question.');
  }
  function remove(t:Thread){
    if(update(threads.filter(row=>row.id!==t.id))){if(id===t.id)change('');report('Notebook deleted.');}
  }
  async function ask(raw:string){
    const q=raw.trim().slice(0,320);
    if(!q||!source.trim()||danger)return;
    halt();
    if(restricted(q+' '+source)){report('Remove private information before asking.');return;}
    const task=new AbortController();pending.current=task;setBusy(true);setNotice('Finding a passage on this phone…');
    const outline=/^(?:summary|summarize|outline|key points)$/i.test(q);
    try{
      const prior=followUp(q,current);
      let answer='',passage='';
      if(outline)answer=studyOutline(source).join(' ').slice(0,1500);
      else if(/[a-z]/i.test(q)&&!/[^\u0000-\u024F\s.,’“”?!-]/u.test(q)){
        const modelAnswer=await extract(source,q,task.signal);
        if(modelAnswer){
          answer='Possible answer from passage '+modelAnswer.passage+'. '+modelAnswer.text;
          passage=modelAnswer.quote;
        }
      }
      if(!answer&&prior){
        const number=studyPassages(source).indexOf(prior)+1;
        answer='From the previous passage'+(number?' '+number:'')+'. '+prior;passage=prior;
      }
      if(!answer)answer=studyAnswer(source,q);
      if(task.signal.aborted||document.hidden)return;
      const turn={question:q,answer:answer.slice(0,1600),passage};
      setTurns(old=>[...old,turn].slice(-16));setNotice('');setQuestion('');speakText(turn.answer);
    }catch{
      if(!task.signal.aborted){const fallback=studyAnswer(source,q);report('Model unavailable. Passage search. '+fallback);}
    }finally{if(pending.current===task){pending.current=null;setBusy(false);}}
  }
  useVoiceActions('Notebook',[
    {say:['ask about','ask my notes','मेरे नोट्स से पूछो'],acceptsRest:true,run:q=>void ask(q)},
    {say:['summarize notes','outline','सारांश बताओ'],run:()=>void ask('outline')},
    {say:['read answer','जवाब पढ़ो'],run:()=>speakText(current?.answer??notice,true)},
    {say:['read source','स्रोत पढ़ो'],run:()=>speakText(current?.passage??'',true)},
    {say:['use example','उदाहरण दिखाओ'],run:()=>{change(sample);setQuestion(sampleQuestion);}},
    {say:['new notebook','नई नोटबुक'],run:()=>change('')},
    {say:['ask question','सवाल पूछो'],run:()=>void ask(question)},
  ]);
  return <Screen title="Notebook" icon="chat" tone="hearing" subtitle="Ask questions about your own text.">
    <Card>
      <label className="field"><span>Notes or article</span>
        <textarea rows={5} maxLength={16000} value={source} onChange={e=>change(e.target.value)} placeholder="Paste a passage or load an example" autoComplete="off"/></label>
      <div className="button-row">
        <Button disabled={busy} onClick={()=>{change(sample);setQuestion(sampleQuestion);}}>Use example</Button>
        <Button disabled={!source||busy||privateText} onClick={()=>void ask('outline')}>Key points</Button>
      </div>
      <form className="stack" onSubmit={e=>{e.preventDefault();void ask(question);}}>
        <Field label="Question" value={question} onChange={v=>{halt();setNotice('');setQuestion(v.slice(0,320));}} placeholder="Where does Maya study physics?"/>
        {busy?<Button onClick={()=>{halt();setNotice('Stopped.');}}>Stop question</Button>:
          <Button type="submit" kind="primary" disabled={!source.trim()||!question.trim()||privateText||danger}>Ask about notes</Button>}
      </form>
      {privateText&&<Note kind="warn">Remove private details first.</Note>}
      {notice&&<p role="status">{notice}</p>}
      {current&&!privateText&&<div aria-live="polite"><p className="see-reply">{current.answer}</p>
        {current.passage&&<blockquote>{current.passage}</blockquote>}
        <div className="button-row">
          <Button onClick={()=>speakText(current.answer,true)}>Read answer</Button>
          <Button onClick={()=>openBraille(current.answer)}>Braille</Button>
          <Button onClick={()=>{setQuestion(current.question);setTurns(turns.slice(0,-1));}}>Edit question</Button>
        </div>
      </div>}
      <p className="small muted">The offline English model selects words from a passage. Check the quote. Other scripts use passage search. Changing the text clears this conversation.</p>
      <Button onClick={()=>change('')}>New notebook</Button>
    </Card>
    {turns.length>1&&<More title="Earlier questions">{turns.slice(0,-1).map((t,i)=><div key={i}><strong>{t.question}</strong><p>{t.answer}</p></div>)}</More>}
    <More title="Save a copy on this phone">
      <p>Private until you save. Saved copies include the text and the latest 16 questions and replies. Avoid sensitive information. Stop clears the open copy.</p>
      <Field label="Notebook title" value={title} onChange={v=>setTitle(v.slice(0,60))}/>
      <Segmented label="Keep for" value={days} onChange={setDays} options={[{label:'1 day',value:'1'},{label:'7 days',value:'7'},{label:'30 days',value:'30'}]}/>
      <Button disabled={busy||!title.trim()||!source.trim()||privateText||restricted(title)} onClick={save}>{id?'Update saved copy':'Save notebook'}</Button>
    </More>
    {!!threads.length&&<Card><h2>Saved notebooks</h2>{threads.map(t=><section key={t.id}>
      <h3>{t.title}</h3><p>Expires {new Date(t.until).toLocaleDateString()} · {t.turns.length} questions</p>
      <div className="button-row"><Button label={'Resume '+t.title} onClick={()=>resume(t)}>Resume</Button>
      <Button label={'Delete '+t.title} onClick={()=>remove(t)}>Delete</Button></div>
    </section>)}</Card>}
  </Screen>;
}
