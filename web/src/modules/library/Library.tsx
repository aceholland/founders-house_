import { practiceFile, weatherText } from './practice';
import { openNotebook } from '../notebook/handoff';
import { useEffect, useRef, useState } from 'react';
import { onStopAll, feedback, useCaption } from '../../core/feedback';
import { speak, stopSpeaking } from '../../core/speech';
import { useVoiceActions } from '../../core/voice';
import { ownResource, type ResourceOwner } from '../../core/resources';
import type { OcrLang } from '../../core/ocr';
import { Screen, Card, Button, Field, Toggle, More, Note } from '../../ui/kit';
import { speechLanguage } from '../read/reading';
import { studyAnswer, studyOutline } from '../read/study';
import { openBraille } from '../braille/tactile';
import { chunks, findPart, htmlArticle, neighbor, plainArticle, privateText, type Article, type PartKind } from './article';
import { comparePhoto, inspectPhoto, loadPhoto } from './photo';
import './library.css';

type Pick = {file:File; kind:'photo'|'article'|'text'};
const fileKind=(file:File):Pick['kind']|undefined=>{
  if(/\.(jpe?g|png|webp)$/i.test(file.name)||/^image\/(?:jpeg|png|webp)$/.test(file.type))return 'photo';
  if(/\.html?$/i.test(file.name)||file.type==='text/html')return 'article';
  if(/\.(txt|md|markdown)$/i.test(file.name)||/^text\/(?:plain|markdown)$/.test(file.type))return 'text';
};

export default function Library(){
  const [picked,setPicked]=useState<Pick|null>(null);
  const [article,setArticle]=useState<Article|null>(null);
  const [paste,setPaste]=useState<string|null>(null);
  const [current,setCurrent]=useState(0);
  const [link,setLink]=useState(-1);
  const [back,setBack]=useState<number[]>([]);
  const [question,setQuestion]=useState('');
  const [answer,setAnswer]=useState('');
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState('');
  const [playing,setPlaying]=useState(false);
  const [preview,setPreview]=useState(false);
  const [allowed,setAllowed]=useState(false);
  const [photo,setPhoto]=useState(false);
  const [lang,setLang]=useState<OcrLang>('eng');
  const [hand,setHand]=useState(false);
  const input=useRef<HTMLInputElement>(null);
  const stage=useRef<HTMLCanvasElement>(null);
  const image=useRef<HTMLCanvasElement|null>(null);
  const job=useRef<ResourceOwner|null>(null);
  const generation=useRef(0);
  const playingNow=useRef(false);
  const active=useCaption();
  const visible=!!article && (!article.sensitive||allowed);
  const parts=article?.parts??[];
  const links=article?.links??[];
  const section=parts[current];
  const chosen=links[link];
  const headingList=parts.map((part,i)=>({part,i})).filter(x=>x.part.kind==='heading');
  const text=parts.map(p=>p.text).join('\n');

  function pause(){
    generation.current++;
    if(playingNow.current&&!feedback.current)stopSpeaking();
    playingNow.current=false;
    setPlaying(false);
  }
  function release(){
    pause();job.current?.release();
    if(image.current)image.current.width=0;
    image.current=null;
    if(stage.current)stage.current.width=0;
  }
  function clear(){
    release();
    setArticle(null);setCurrent(0);setLink(-1);setBack([]);setQuestion('');setAnswer('');setPicked(null);
    setPreview(false);setAllowed(false);setPhoto(false);setPaste(null);setMessage('');setBusy('');
    if(input.current)input.current.value='';
  }
  useEffect(()=>{
    const off=onStopAll(clear);
    return ()=>{off();release();};
  },[]);
  useEffect(()=>{if(active.event)pause();},[active]);
  useEffect(()=>{
    if(!stage.current||!image.current||!visible)return;
    const s=stage.current,i=image.current;
    const f=Math.min(1,540/Math.max(i.width,i.height));
    s.width=Math.max(1,Math.round(i.width*f));s.height=Math.max(1,Math.round(i.height*f));
    s.getContext('2d')?.drawImage(i,0,0,s.width,s.height);
    return ()=>{s.width=0;};
  },[photo,visible,article]);

  function begin(label:string){
    pause();job.current?.release();setMessage('');setBusy(label);
    const owner=job.current=ownResource('library',{exclusive:true});
    owner.cleanup(()=>setBusy(''));
    return owner;
  }
  function pick(file?:File){
    if(!file)return;
    clear();
    const kind=fileKind(file);
    if(!kind||!file.size||file.size>(kind==='photo'?16:1)*1024*1024){
      setMessage('Choose a JPEG, PNG or WebP up to 16 MB, or an HTML, Markdown or text document up to 1 MB.');return;
    }
    setPicked({kind,file});
  }
  async function example(kind:'article'|'text'|'photo'){
    if(busy||picked||article||paste!==null)return;
    if(kind==='text'){pick(new File([weatherText],'Sample water cycle.txt',{type:'text/plain'}));return;}
    if(kind==='article'){
      pick(new File(['<article><h1>Water cycle</h1><p>Rain falls from clouds.</p><h2>Evaporation</h2><p>Sunlight warms water. Water evaporates and forms clouds again.</p></article>'],'Sample water cycle.html',{type:'text/html'}));return;
    }
    const op=begin('Preparing sample photo…');
    try{
      const file=await practiceFile('library');
      if(op.active)pick(file);
    }catch{if(op.active)setMessage('Unable to prepare the sample photo. Choose a file instead.');}
    finally{op.release();}
  }
  async function open(){
    if(!picked||busy)return;
    const {kind,file}=picked;
    const owner=begin(kind==='photo'?'Checking objects and text…':'Reading selected file…');
    if(!owner.active)return;
    const abort=new AbortController();
    owner.cleanup(()=>abort.abort());
    let buffer:HTMLCanvasElement|undefined;
    try {
      let content:Article;
      if(kind==='photo'){
        buffer=await loadPhoto(file);
        if(!owner.active)return;
        content=await inspectPhoto(buffer,lang,hand,abort.signal);
      } else {
        const raw=await file.text();
        if(!owner.active)return;
        if(raw.includes('\0'))throw new Error();
        content=kind==='article'?htmlArticle(raw):plainArticle(raw);
      }
      if(!owner.active)return;
      if(buffer){image.current=buffer;buffer=undefined;setPhoto(true);}
      setArticle(content);setPicked(null);
      setMessage(content.sensitive?'Sensitive text may be present. Content hidden.':'Ready. Say read selection or next heading.');
    } catch {
      if(owner.active)setMessage('Could not read this file. Check the format and choose it again.');
    } finally {
      if(buffer)buffer.width=0;
      owner.release();
    }
  }
  async function compare(){
    const i=image.current;
    if(!visible||!i||busy)return;
    const owner=begin('Comparing the centre of your photo…');
    const valid=()=>owner.active&&image.current===i;
    try{
      const result=await comparePhoto(i,valid);
      if(valid())setAnswer(result);
    }catch{if(valid())setMessage('Item comparison unavailable.');}
    finally{owner.release();}
  }
  async function pasteOnce(){
    clear();
    const owner=begin('Requesting a clipboard preview…');
    if(!owner.active)return;
    try {
      const raw=await navigator.clipboard.readText();
      if(!owner.active)return;
      if(!raw.trim()||raw.length>16000)throw new Error();
      setPaste(raw);
    }catch{
      if(owner.active){setPaste('');setMessage('Clipboard unavailable, empty or over 16,000 characters. Paste the text you want manually.');}
    }finally{owner.release();}
  }
  function readPaste(){
    if(!paste?.trim())return;
    const t=paste;clear();
    try{setArticle(plainArticle(t));setMessage('Text ready.');}
    catch{setMessage('Enter a readable passage.');}
  }
  async function copy(){
    if(!preview||!visible||article?.sensitive||!section)return;
    const owner=begin('Copying selected section…');
    if(!owner.active)return;
    try {
      await navigator.clipboard.writeText(section.text);
      if(owner.active)setMessage('Section copied to the system clipboard.');
    }catch{if(owner.active)setMessage('Copy unavailable. Select the text to copy manually.');}
    finally{if(owner.active)setPreview(false);owner.release();}
  }

  async function play(from=current,only?:string){
    pause();
    if(!visible||!section||feedback.current||document.hidden)return;
    const token=generation.current;
    const values=only?chunks(only):parts.slice(from).map(p=>p.text);
    playingNow.current=true;setPlaying(true);
    try{
      for(let i=0;i<values.length;i++){
        if(token!==generation.current||document.hidden||feedback.current)return;
        if(!only){setCurrent(from+i);setPreview(false);}
        await speak(values[i],{lang:speechLanguage(lang,values[i]),force:true,interrupt:i===0});
      }
    }finally{
      if(token===generation.current){playingNow.current=false;setPlaying(false);}
    }
  }
  function jump(n:number,remember=false){
    if(!visible||!parts[n])return;
    pause();setPreview(false);setLink(-1);setAnswer('');setMessage('');
    if(remember)setBack(h=>[...h.slice(-19),current]);
    setCurrent(n);
  }
  function move(d:1|-1,kind?:PartKind,spoken=false){
    if(!visible)return;
    const n=neighbor(parts,current,d,kind);
    if(n===current){setMessage('No more matching sections in that direction.');return;}
    jump(n);
    if(spoken)void play(n,parts[n].text);
  }
  function find(q:string){
    if(!visible)return;
    const n=findPart(parts,q,current);
    if(n<0){setMessage('No matching section.');return;}
    jump(n,true);
  }
  function ask(q?:string){
    if(!visible)return;
    pause();setMessage('');
    if(q!==undefined)setQuestion(q);
    const response=q===undefined?studyOutline(text).join('\n\n'):studyAnswer(text,q);
    setAnswer(response||'No matching passages.');
  }
  function review(n:number,spoken=false){
    if(!visible||!links[n])return;
    pause();setPreview(false);setLink(n);setMessage('');
    const item=links[n];
    if(spoken)void play(current,item.name+'. '+(item.internal?'Section in this document.':'External site '+item.target+'. Preview only.'));
  }
  function follow(){
    if(!visible||!chosen?.internal)return;
    const n=parts.findIndex(p=>p.id===chosen.target);
    if(n<0)setMessage('That section is missing from the selected article.');
    else jump(n,true);
  }
  function goBack(){
    if(!back.length)return;
    jump(back[back.length-1]);setBack(h=>h.slice(0,-1));
  }
  useVoiceActions('Library',[
    {say:['sample document'],run:()=>void example('text')},
    {say:['sample article'],run:()=>void example('article')},
    {say:['sample photo'],run:()=>void example('photo')},
    {say:['open this document','describe this photo'],run:()=>void open()},
    {say:['read selection','read article','resume reading'],run:()=>void play()},
    {say:['next heading'],run:()=>move(1,'heading',true)},
    {say:['next section','next paragraph'],run:()=>move(1,undefined,true)},
    {say:['previous section','previous paragraph'],run:()=>move(-1,undefined,true)},
    {say:['previous heading'],run:()=>move(-1,'heading',true)},
    {say:['next label'],run:()=>move(1,'label',true)},
    {say:['previous label'],run:()=>move(-1,'label',true)},
    {say:['pause reading','hold reading'],run:pause},
    {say:['read section','repeat section'],run:()=>void play(current,section?.text)},
    {say:['next link'],run:()=>review(link+1,true)},
    {say:['previous link'],run:()=>review(link-1,true)},
    {say:['follow section'],run:follow},
    {say:['back to passage'],run:goBack},
    {say:['find passage','find text'],acceptsRest:true,run:find},
    {say:['ask about','ask reading'],acceptsRest:true,run:q=>ask(q)},
    {say:['read answer'],run:()=>{if(answer)void play(current,answer);}},
    {say:['key passages','outline'],run:()=>ask()},
    {say:['clear selection'],run:clear}
  ]);

  return <Screen title="Library" icon="book" tone="visual" subtitle="Read a saved page or explore one photo">
    <Card className="library-source">
      <h2 className="card-title">Choose what to read</h2>
      <p>Photos up to 16 MB. Text, Markdown and saved HTML up to 1 MB. Riri uses only the file or text you select.</p>
      <div className="button-row">
        <input type="file" accept="image/jpeg,image/png,image/webp,text/plain,text/html,.txt,.md,.html,.htm,.markdown"
          ref={input} hidden onChange={e=>{pick(e.target.files?.[0]);e.target.value='';}}/>
        <Button icon="download" kind="primary" onClick={()=>{pause();input.current?.click();}}>Choose a file</Button>
        <Button onClick={()=>{clear();setPaste('');}}>Paste or type text</Button>
        {(article||paste!==null||picked||busy)&&<Button onClick={clear}>{busy?'Cancel':'Clear selection'}</Button>}
      </div>
      {!busy&&!picked&&!article&&paste===null&&<div className="button-row">
        <Button onClick={()=>void example('text')}>Sample document</Button>
        <Button onClick={()=>void example('article')}>Sample article</Button>
        <Button onClick={()=>void example('photo')}>Sample photo</Button>
      </div>}
      <p className="small" role="status">{busy||message}</p>
      <p className="small">Your selection stays in this workspace until you clear it, leave or stop. No camera, automatic clipboard reads or webpage requests.</p>
    </Card>

    {picked && <Card className="library-current">
      <h2 className="card-title">Review selection</h2>
      <p><bdi>{picked.file.name}</bdi> · {Math.ceil(picked.file.size/1024)} KB</p>
      {picked.kind==='photo'&&<>
        <p>Riri checks this photo for objects and text. Positions refer to the image, not your surroundings.</p>
        <div className="field"><label htmlFor="lib-script">Photo text</label>
          <select id="lib-script" value={lang} disabled={!!busy} onChange={e=>setLang(e.target.value as OcrLang)}>
            <option value="eng">English</option><option value="hin">हिन्दी</option>
            <option value="eng+hin">English + हिन्दी</option><option value="tam">தமிழ்</option><option value="tel">తెలుగు</option>
          </select>
        </div>
        <Toggle label="Try handwriting recognition" checked={hand} hint="Experimental. Check the result." onChange={v=>{if(!busy)setHand(v);}}/>
      </>}
      <Button kind="primary" disabled={!!busy} onClick={()=>void open()}>{picked.kind==='photo'?'Describe this photo':'Open this document'}</Button>
    </Card>}

    {paste!==null&&<Card>
      <h2 className="card-title">Preview your text</h2>
      <p>Check your surroundings before pasting. Up to 16,000 characters.</p>
      <Button onClick={()=>void pasteOnce()} disabled={!!busy}>Preview clipboard once</Button>
      <label htmlFor="lib-paste">Paste or type below</label>
      <textarea id="lib-paste" className="textarea" autoComplete="off" spellCheck={false} rows={5} value={paste}
        maxLength={16000} onChange={e=>setPaste(e.target.value)}/>
      {privateText(paste)&&<Note kind="warn">This may contain private information. Remove passwords or codes before reading.</Note>}
      <Button kind="primary" disabled={!paste.trim()||!!busy} onClick={readPaste}>Use this text</Button>
    </Card>}

    {article?.sensitive&&<Card>
      <Note kind="warn">This selection may contain sensitive information. Keep passwords and codes private. Copy and transfer are disabled.</Note>
      <Toggle label="Reveal this selection and allow spoken reading" checked={allowed}
        onChange={v=>{pause();setAllowed(v);setAnswer('');setQuestion('');}}/>
    </Card>}

    {visible&&article&&section&&<>
      <Card className="library-current">
        {photo&&<>
          <canvas ref={stage} className="library-photo" aria-label="Selected photo"/>
          <p className="small">{current===0?'':parts[0].text} Object labels are estimates.</p>
          <Button disabled={!!busy} onClick={()=>void compare()}>Compare centre with my items</Button>
          <p className="small">Uses the examples you taught in See. No new item is saved.</p>
        </>}
        {article.limited&&<Note kind="warn">Partial reading. Open smaller sections to read everything.</Note>}
        <h2 className="card-title" aria-live="polite">Section {current+1} of {parts.length} · {section.kind}</h2>
        <p className="library-passage">{section.text}</p>
        <div className="button-row">
          {playing?<Button icon="pause" onClick={pause}>Pause</Button>:
            <Button kind="primary" icon="play" onClick={()=>void play()}>Read from here</Button>}
          <Button onClick={()=>void play(current,section.text)}>Read section</Button>
          <Button disabled={!current} onClick={()=>move(-1)}>Previous section</Button>
          <Button disabled={current===parts.length-1} onClick={()=>move(1)}>Next section</Button>
          <Button disabled={!current} onClick={()=>jump(0,true)}>Start over</Button>
          {!!back.length&&<Button onClick={goBack}>Back to passage</Button>}
        </div>
        {headingList.length>0&&<>
          <div className="button-row">
            <Button onClick={()=>move(-1,'heading')}>Previous heading</Button>
            <Button onClick={()=>move(1,'heading')}>Next heading</Button>
          </div>
          <More title={'Headings ('+headingList.length+')'}>
            {headingList.map(({part,i})=><Button key={i} onClick={()=>jump(i,true)}>{part.text}</Button>)}
          </More>
        </>}
        {parts.some(p=>p.kind==='label')&&<div className="button-row">
          <Button onClick={()=>move(-1,'label')}>Previous label</Button>
          <Button onClick={()=>move(1,'label')}>Next label</Button>
        </div>}
        {!article.sensitive&&<div className="button-row">
          <Button icon="dots" onClick={()=>openBraille(section.text)}>Braille</Button>
          <Button onClick={()=>{pause();setPreview(true);}}>Preview copy</Button>
        </div>}
        {preview&&<div className="stack">
          <p>Copy this section to the system clipboard? Other apps may access it.</p>
          <blockquote>{section.text}</blockquote>
          <div className="button-row">
            <Button disabled={!!busy} onClick={()=>void copy()}>Confirm copy</Button>
            <Button onClick={()=>setPreview(false)}>Cancel copy</Button>
          </div>
        </div>}
      </Card>
      {links.length>0&&<Card className="library-current">
        <h2 className="card-title">Links in the document</h2>
        <p>Review links without opening a browser. You can follow sections inside this document.</p>
        <div className="button-row">
          <Button disabled={link<1} onClick={()=>review(link-1)}>Previous link</Button>
          <Button disabled={link>=links.length-1} onClick={()=>review(link+1)}>Next link</Button>
        </div>
        {chosen&&<>
          <p>{link+1} of {links.length}. {chosen.name} · {chosen.internal?'In this document':chosen.target}</p>
          {chosen.internal&&<Button onClick={follow}>Follow section</Button>}
        </>}
      </Card>}
      <Card className="library-current">
        <h2 className="card-title">Explore the reading</h2>
        <Field label="Words or a question" value={question} onChange={v=>{pause();setAnswer('');setQuestion(v.slice(0,500));}}/>
        <div className="button-row">
          <Button disabled={!question.trim()} onClick={()=>find(question)}>Find next</Button>
          <Button disabled={!question.trim()} onClick={()=>ask(question)}>Find passages</Button>
          <Button onClick={()=>ask()}>Key passages</Button>
        </div>
        <p className="small">Answers quote the first 150 passages. For photos, they use the description and detected text.</p>
        {answer&&<>
          <p className="library-answer" role="status">{answer}</p>
          <Button icon="play" onClick={()=>void play(current,answer)}>Read answer</Button>
        </>}
        {!article.sensitive&&parts.some(p=>p.kind==='text')&&<Button kind="primary"
          onClick={()=>{pause();openNotebook(text);}}>Ask about this text</Button>}
      </Card>
    </>}
  </Screen>;
}
