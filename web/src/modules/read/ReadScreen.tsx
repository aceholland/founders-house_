import { useEffect, useMemo, useRef, useState } from 'react';
import { announce, feedback, onStopAll, Priority, useCaption } from '../../core/feedback';
import { grabFrame, useCamera } from '../../core/camera';
import { cer, imageFileToCanvas, type OcrLang, type OcrResult, recognize } from '../../core/ocr';
import { navigate, useRoute } from '../../core/nav';
import { exampleInput, isRehearsal } from '../../core/rehearsal';
import { canListen, listen, type Listener, speak, stopSpeaking } from '../../core/speech';
import { Big, Button, Card, Field, More, Note, Pill, Screen, Segmented, Toggle } from '../../ui/kit';
import { useVoiceActions } from '../../core/voice';
import { ownResource, type ResourceOwner } from '../../core/resources';
import { getProfile } from '../../core/profile';
import { extractVisit } from '../trip/visit';
import { reviewRoute } from '../routes/destination';
import { remember } from '../scene/memory';
import { openBraille } from '../braille/tactile';
import { openNotebook } from '../notebook/handoff';
import { planFromReading } from '../plans/handoff';
import { liveActions } from '../../core/assistant';
import { MAX_READING, studyAnswer, studyOutline } from './study';
import {
  applyCorrections, CORR_KEY, linesOf, loadCorrections, privateReading, safeFix, speechLanguage, textWords, type Word
} from './reading';
import './read.css';

type InputKind = 'print' | 'handwriting';
const languages = {eng:'English',hin:'हिन्दी', 'eng+hin':'English + हिन्दी',tam:'தமிழ்',tel:'తెలుగు'};
const PER_PAGE = 150;
const danger = () => feedback.current?.priority===Priority.DANGER;

export function ReadScreen() {
  const rehearsal=isRehearsal();
  const sampleLine=exampleInput()==='ink';
  const cam = useCamera('environment');
  const mode = useRoute().params.get('mode');
  const caption = useCaption();
  const [lang,setLang] = useState<OcrLang>('eng');
  const [kind,setKind] = useState<InputKind>(mode==='handwriting'||sampleLine?'handwriting':'print');
  const [single,setSingle] = useState(sampleLine);
  const [busy,setBusy] = useState(false);
  const [result,setResult] = useState<OcrResult|null>(null);
  const [words,setWords] = useState<Word[]>([]);
  const [selected,setSelected] = useState<number|null>(null);
  const [fix,setFix] = useState('');
  const [keep,setKeep] = useState(false);
  const [fixes,setFixes] = useState<ReturnType<typeof loadCorrections>>(()=>rehearsal?{}:loadCorrections());
  const [error,setError] = useState('');
  const [status,setStatus] = useState('');
  const [reading,setReading] = useState(false);
  const [line,setLine] = useState(0);
  const [resume,setResume] = useState(false);
  const [reference,setReference] = useState('');
  const [destination,setDestination] = useState<string|null>(null);
  const [draft,setDraft] = useState('');
  const [editing,setEditing] = useState(mode==='study');
  const [question,setQuestion] = useState('');
  const [reply,setReply] = useState('');
  const [listening,setListening] = useState(false);
  const [page,setPage] = useState(0);
  const [allowSpeech,setAllowSpeech] = useState(false);
  const scan = useRef<ResourceOwner|null>(null);
  const capture = useRef<ResourceOwner|null>(null);
  const mic = useRef<Listener|null>(null);
  const turn = useRef(0);
  const playback = useRef(0);
  const delayedRead = useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const fileInput = useRef<HTMLInputElement>(null);
  const lines = useMemo(()=>linesOf(words),[words]);
  const text = lines.join('\n');
  const sensitive = privateReading(text);
  const visit = extractVisit(text);
  const advanced = kind==='handwriting' || lang==='tam' || lang==='tel';
  const pageStart = page * PER_PAGE;
  const restricted = sensitive && !allowSpeech;
  const answerRef = useRef<HTMLDivElement>(null);

  const report = (message:string) => {
    setStatus(message);
    if (!feedback.current) announce(message);
  };
  const stopListening = () => {
    turn.current++;
    mic.current?.stop(); mic.current=null; setListening(false);
  };
  const cancelRead = () => {
    playback.current++;
    clearTimeout(delayedRead.current);
    delayedRead.current=undefined;
    if (feedback.current?.priority!==Priority.DANGER) stopSpeaking();
    setReading(false);
  };
  const stop = () => {
    capture.current?.release(); scan.current?.release();
    cancelRead(); stopListening(); cam.stop();
    setBusy(false); setAllowSpeech(false);
  };
  const reset = () => {
    cancelRead(); stopListening();
    setResult(null); setWords([]); setLine(0); setResume(false); setPage(0);
    setDraft(''); setEditing(false); setDestination(null); setSelected(null); setFix('');
    setKeep(false); setQuestion(''); setReply(''); setReference(''); setError(''); setStatus('');
    setAllowSpeech(false);
  };

  useEffect(()=>onStopAll(()=>{stop();reset();}),[]);
  useEffect(()=>()=>{
    capture.current?.release(); scan.current?.release();
    turn.current++; mic.current?.stop(); playback.current++;
    clearTimeout(delayedRead.current);
    if (!feedback.current) stopSpeaking();
  },[]);
  useEffect(()=>{
    if (mode==='handwriting') setKind('handwriting');
    else if (mode==='study') { setDraft(text); setEditing(!text); }
  },[mode]);
  useEffect(()=>{
    if (caption.event?.priority===Priority.DANGER) {
      playback.current++; clearTimeout(delayedRead.current); setReading(false); stopListening();
    }
  },[caption]);

  async function play(values=lines, start=0, explicit=true) {
    if (!values.length || danger()) return;
    if (!allowSpeech && privateReading(values.join('\n'))) { report('Review sensitive text and enable speech first.'); return; }
    cancelRead(); stopListening();
    const id=playback.current;
    setReading(true); setResume(false);
    for (let n=start;n<values.length;n++) {
      setLine(n);
      // Bound the platform TTS request and wait for each utterance before queuing the next.
      for (const chunk of values[n].match(/.{1,320}(?:\s|$)|.{1,320}/gu)??[]) {
        if (id!==playback.current || document.hidden || danger()) return;
        await speak(chunk,{force:explicit,lang:speechLanguage(lang,chunk)});
        if (id!==playback.current) return;
      }
    }
    if (id===playback.current) { setReading(false); setLine(0); }
  }
  function speakSelection(value:string) {
    if (!value || restricted || feedback.current?.priority===Priority.DANGER) return;
    cancelRead(); stopListening();
    void speak(value,{force:true,interrupt:true,lang:speechLanguage(lang,value)});
  }
  function step(dir:number) {
    if (!lines.length || restricted) return;
    const n=Math.max(0,Math.min(lines.length-1,line+dir));
    setLine(n); setResume(true); speakSelection(lines[n]);
  }
  function begin() {
    reset();
    const owner=ownResource('document',{exclusive:true});
    scan.current=owner;
    setBusy(true);
    owner.cleanup(()=>setBusy(false));
    return owner;
  }
  async function run(canvas:HTMLCanvasElement,owner=begin()) {
    if (!owner.active) { canvas.width=0; return; }
    const abort = new AbortController();
    owner.cleanup(()=>abort.abort());
    report('Reading on this device.');
    try {
      const r=await recognize(canvas,lang,{engine:kind,singleLine:advanced&&single,signal:abort.signal});
      if (!owner.active) return;
      const found = applyCorrections(r.words,fixes);
      setResult(r); setWords(found);
      if (!found.length) { report(r.note ?? 'No text found. Try a closer view with more light.'); return; }
      const low=found.filter(w=>w.confidence<60).length;
      const privateText=privateReading(r.text)||privateReading(linesOf(found).join('\n'));
      report(found.length+' words found.'+(low?' '+low+' uncertain.':'')+
        (privateText?' Check the text privately before playing it aloud.':''));
      if (!privateText && getProfile().speech) {
        delayedRead.current=setTimeout(()=>{
          if (getProfile().speech && !feedback.current) void play(linesOf(found),0,false);
        },1100);
      }
    } catch {
      if (owner.active) setError('Reading failed. Check that the offline language model is available and try another image.');
    } finally { canvas.width=0; owner.release(); }
  }
  async function photograph(voice=false) {
    if (busy) return;
    const owner=capture.current=ownResource('document-capture',{exclusive:true});
    try {
      const v=cam.videoRef.current;
      if (!v?.srcObject) {
        if (!await cam.start('environment') || !voice) return;
      }
      if (!owner.active) return;
      const video=cam.videoRef.current;
      if (!video?.videoWidth || video.readyState<2) { report('Camera starting. Hold still and try again.'); return; }
      await run(grabFrame(video,2000));
    } catch { if (owner.active) setError('The image could not be captured.'); }
    finally { owner.release(); }
  }

  function loadText(value:string) {
    const content=value.trim().slice(0,MAX_READING);
    if (!content) { setError('Enter some text first.'); return; }
    reset();
    setWords(textWords(content));
    report('Text ready to read or study.');
  }
  async function fromFile(file?:File) {
    if (!file || busy) return;
    const owner=begin();
    try {
      if (file.type==='text/plain' || /\.txt$/i.test(file.name)) {
        if (file.size>MAX_READING*4) throw new Error();
        const t=await file.text();
        if (!owner.active) return;
        if (t.length>MAX_READING || t.includes('\0')) throw new Error();
        loadText(t);
      } else {
        if (file.size>25*1024*1024 || /svg/i.test(file.type)) throw new Error();
        const image=await imageFileToCanvas(file);
        if (owner.active) await run(image,owner);
        else image.width=0;
      }
    } catch {
      if (owner.active) setError('Choose a photo up to 25 MB or a plain text file up to 16,000 characters.');
    } finally { owner.release(); }
  }
  function beginEdit() {
    cancelRead(); stopListening(); setReply(''); setDraft(text); setEditing(true); setSelected(null);
  }

  function dictate(onValue:(s:string)=>void) {
    if (listening) { stopListening(); return; }
    cancelRead(); stopListening();
    const id=turn.current;
    setListening(true);
    mic.current=listen({
      lang:speechLanguage(lang,text),
      onText:(value,final)=>{
        if (turn.current!==id || !final) return;
        stopListening(); onValue(value);
      },
      onEnd:()=>{ if (turn.current===id) setListening(false); },
      onError:s=>{ if (turn.current===id) { setError(s); setListening(false); } }
    });
  }
  function correct() {
    if (selected===null || !words[selected] || !fix.trim()) return;
    const original=result?.words[selected]?.text??words[selected].text;
    const value=fix.trim();
    let saved=false;
    if (!isRehearsal() && keep && safeFix(original,value)) {
      const pairs=Object.entries(fixes).filter(([k])=>k!==original).slice(-99);
      const next=Object.fromEntries([...pairs,[original,value]]);
      try { localStorage.setItem(CORR_KEY,JSON.stringify(next)); setFixes(next); saved=true; }
      catch { setError('Unable to save a recurring correction.'); }
    }
    cancelRead(); stopListening();
    // Retain the model score. A user correction is separately identified.
    setWords(old=>old.map((w,i)=>i===selected?{...w,text:value,corrected:true}:w));
    setReply(''); setDestination(null); setSelected(null); setFix(''); setKeep(false); setAllowSpeech(false);
    report(saved?'Corrected. Future exact matches will also use your change.':'Corrected for this reading.');
  }
  function clearFixes() {
    if(isRehearsal())return;
    if (!confirm('Delete every recurring correction on this device?')) return;
    try {
      localStorage.removeItem(CORR_KEY); setFixes({});
      report('Recurring corrections cleared. Current text is unchanged.');
    } catch { setError('Could not clear saved corrections.'); }
  }
  function study(q?:string) {
    if (!text || editing) { report('Capture a page or apply your text first.'); return; }
    cancelRead(); stopListening();
    const value=q===undefined?studyOutline(text).join('\n\n'):studyAnswer(text,q);
    const answer=value||'No passages found.';
    if (q!==undefined) setQuestion(q);
    setReply(answer);
    if (!restricted && getProfile().speech && !feedback.current) {
      void speak(answer,{interrupt:true,lang:speechLanguage(lang,answer)});
    }
    requestAnimationFrame(()=>answerRef.current?.focus());
  }
  const pause = () => {cancelRead();setResume(true);};
  useVoiceActions('Read',[
    {say:['read this','read this page','read page','read','scan','scan page','पढ़ो'],run:()=>void photograph(true)},
    {say:['camera','open camera'],run:()=>void cam.start('environment')},
    {say:['stop camera','cancel scan'],run:stop},
    {say:['read aloud','read again','again'],run:()=>void play()},
    {say:['resume reading'],run:()=>void play(lines,line)},
    {say:['next line','next'],run:()=>step(1)},
    {say:['previous line','previous'],run:()=>step(-1)},
    {say:['repeat line'],run:()=>step(0)},
    {say:['stop reading','pause reading'],run:pause},
    {say:['hindi'],run:()=>setLang('hin')},
    {say:['english'],run:()=>setLang('eng')},
    {say:['tamil'],run:()=>setLang('tam')},
    {say:['telugu'],run:()=>setLang('tel')},
    {say:['handwriting','handwritten'],run:()=>setKind('handwriting')},
    {say:['printed','print'],run:()=>setKind('print')},
    {say:['single line'],run:()=>{setKind('handwriting');setSingle(true);}},
    {say:['whole page'],run:()=>setSingle(false)},
    {say:['study','key passages','outline','summarize','read key passages'],run:()=>study()},
    {say:['study question','ask about','find passage','ask about this reading'],acceptsRest:true,run:q=>study(q)},
    ...['which','what','where','when','why','who','how'].map(word=>({say:[word],acceptsRest:true,run:(rest:string)=>study(word+' '+rest)})),
    {say:['send to braille','read in braille','open in braille'],run:()=>{
      if(!text||sensitive||editing){report('Choose a reading without private details first.');return;}
      cancelRead();stopListening();openBraille(text);
    }}
  ]);

  const source = selected===null?'':result?.words[selected]?.text??words[selected]?.text??'';
  const canKeep=!rehearsal&&safeFix(source,fix);
  const hasText=words.length>0;
  return (
    <Screen title="Read" subtitle="Read a page, correct a word or study your notes" tone="visual" icon="book">
      <Card className="reader-controls">
        <Segmented label="Text type" value={kind} onChange={setKind}
          options={[{value:'print',label:'Printed'},{value:'handwriting',label:'Handwriting'}]}/>
        <div className="field">
          <label htmlFor="reading-language">Reading language</label>
          <select id="reading-language" value={lang} onChange={e=>setLang(e.target.value as OcrLang)}>
            {Object.entries(languages).map(([id,label])=><option value={id} key={id}>{label}</option>)}
          </select>
        </div>
        {advanced && <Segmented label="Area to read" value={single?'line':'page'} onChange={value=>setSingle(value==='line')}
          options={[{value:'page',label:'Whole page'},{value:'line',label:'Single line'}]}/>}
        {kind==='handwriting' && <Note kind="warn">Experimental handwriting recognition uses PaddleOCR on this device. Keep writing horizontal and well lit. Joined letters can be misread, even at high confidence.</Note>}
        {advanced && lang==='eng+hin' && <p className="small muted">Mixed pages use the Devanagari recognizer. Select English for English-only notes.</p>}
        {advanced && single && <p className="small">Frame one horizontal line. This skips page detection.</p>}
      </Card>
      <Card className="camera-card">
        <div className="camera">
          <video ref={cam.videoRef} playsInline muted aria-hidden/>
          {!cam.running && <div className="camera-idle"><p>Hold the page flat in good light.</p></div>}
        </div>
      </Card>
      {(cam.error || error) && <Note kind="warn">{cam.error || error}</Note>}
      <div className="button-row">
        <Button kind="primary" big icon="camera" onClick={()=>void photograph()} disabled={busy}>
          {busy?'Reading…':cam.running?'Read this page':'Open camera'}
        </Button>
        <Button icon="download" onClick={()=>fileInput.current?.click()} disabled={busy}>Photo or text file</Button>
        <input ref={fileInput} type="file" accept="image/*,text/plain,.txt" hidden onChange={e=>{ void fromFile(e.target.files?.[0]); e.target.value=''; }}/>
        {busy && <Button kind="danger" onClick={()=>{stop();report('Reading stopped.');}}>Cancel scan</Button>}
        {cam.running && !busy && <Button onClick={cam.stop}>Stop camera</Button>}
        {!busy && !editing && <Button onClick={beginEdit}>{hasText?'Edit text':'Enter text to study'}</Button>}
        {!hasText && !busy && <Button icon="book" onClick={()=>navigate('/trip')}>Use sample appointment</Button>}
      </div>
      {status && <p className="small muted" role="status">{status}</p>}

      {editing && <Card>
        <h2 className="card-title">Your reading</h2>
        <label htmlFor="reading-draft">Enter or correct up to 16,000 characters</label>
        <textarea id="reading-draft" className="textarea" rows={6} value={draft} maxLength={MAX_READING}
          onChange={e=>setDraft(e.target.value)} autoComplete="off"/>
        <div className="button-row">
          <Button kind="primary" onClick={()=>loadText(draft)} disabled={!draft.trim()}>Use this text</Button>
          {canListen() && <Button icon="mic" onClick={()=>dictate(v=>setDraft(s=>(s+' '+v).trim().slice(0,MAX_READING)))}>{listening?'Stop listening':'Add by voice'}</Button>}
          <Button onClick={()=>{stopListening();setEditing(false);setDraft('');}}>Cancel</Button>
        </div>
      </Card>}

      {hasText && !editing && <>
        <Card className="reader-text">
          <div className="row-between">
            <h2 className="card-title">Text</h2>
            {result && <Pill kind={result.confidence>=75?'ok':'warn'}>Model confidence {Math.round(result.confidence)}%</Pill>}
          </div>
          {result && <p className="small muted">{result.engine}. Scores estimate the original scan and can be wrong.</p>}
          {result?.note && <Note kind="warn">{result.note}</Note>}
          {sensitive && <Toggle checked={allowSpeech} label="Allow speech for this reading"
            hint="This page may contain private information. Check your surroundings before listening."
            onChange={value=>{cancelRead();setAllowSpeech(value);}}/>}
          <div className="button-row">
            {reading?<Button icon="pause" onClick={pause}>Pause</Button>:
              <Button icon="play" kind="primary" disabled={restricted} onClick={()=>void play(lines,resume?line:0)}>{resume?'Resume reading':'Read aloud'}</Button>}
            <Button icon="back" disabled={restricted||line===0} onClick={()=>step(-1)} label="Previous line"/>
            <Button disabled={restricted} onClick={()=>step(0)} label="Repeat current line">Line {line+1} of {lines.length}</Button>
            <Button icon="chevron" disabled={restricted||line===lines.length-1} onClick={()=>step(1)} label="Next line"/>
          </div>
          <p className="ocr-text" lang={speechLanguage(lang,text)}>
            {words.slice(pageStart,pageStart+PER_PAGE).map((w,n)=>{
              const i=pageStart+n;
              const score=result?', model confidence '+Math.round(w.confidence)+' percent':'';
              return <span key={i}>
                {n>0 && words[i-1].line!==w.line?<br/>:n>0?' ':''}
                <button className={'word '+(w.corrected?'edited':w.confidence<60?'low':w.confidence<80?'mid':'')+(selected===i?' sel':'')}
                  onClick={()=>{cancelRead();stopListening();setSelected(i);setFix(w.text);setKeep(false);speakSelection(w.text);}}
                  aria-label={w.text+(w.corrected?', corrected':score)+'. Tap to correct.'}>{w.text}</button>
              </span>;
            })}
          </p>
          {words.length>PER_PAGE && <div className="button-row">
            <Button disabled={!page} onClick={()=>{setPage(page-1);setSelected(null);}}>Previous words</Button>
            <Button disabled={pageStart+PER_PAGE>=words.length} onClick={()=>{setPage(page+1);setSelected(null);}}>More words</Button>
          </div>}
          <p className="small muted">Tap a word to correct it. Underlined words need review. A check marks your edits.</p>
          {selected!==null && words[selected] && <div className="stack">
            <Field label={'Correct “'+words[selected].text+'” to'} value={fix} onChange={value=>setFix(value.slice(0,80))} autoFocus/>
            {canKeep && <Toggle label="Remember this exact correction" hint="Save locally for future scans. Avoid private information."
              checked={keep} onChange={setKeep}/>}
            <div className="button-row">
              <Button kind="primary" onClick={correct} disabled={!fix.trim()}>Apply correction</Button>
              {canListen() && <Button icon="mic" onClick={()=>dictate(v=>setFix(v.slice(0,80)))}>{listening?'Stop listening':'Say correction'}</Button>}
              <Button onClick={()=>{stopListening();setSelected(null);}}>Cancel</Button>
            </div>
          </div>}
          <div className="button-row">
            {!sensitive && <Button icon="dots" onClick={()=>openBraille(text)}>{text.length>8000?'Braille · first 8,000 characters':'Braille'}</Button>}
            <Button onClick={reset}>Clear reading</Button>
          </div>
        </Card>

        <Card className="reader-study">
          <h2 className="card-title">Study this reading</h2>
          {!sensitive&&!!text.trim()&&<Button icon="chat" onClick={()=>openNotebook(text)}>Ask about this text</Button>}
          {!rehearsal&&liveActions()&&!sensitive&&!!text.trim()&&<Button icon="route" onClick={()=>planFromReading(text)}>Prepare an appointment</Button>}
          <p>Find original sentences in the first 150 passages. Each answer includes its passage number.</p>
          <Button onClick={()=>study()} icon="book">Read key passages</Button>
          <form className="stack" onSubmit={e=>{e.preventDefault();study(question);}}>
            <Field label="Ask about this reading" value={question} placeholder="Which planet is closest to the sun?"
              onChange={value=>{cancelRead();setReply('');setQuestion(value.slice(0,500));}}/>
            <div className="button-row">
              <Button kind="primary" type="submit" disabled={!question.trim()}>Find passages</Button>
              {canListen() && <Button icon="mic" onClick={()=>dictate(study)}>{listening?'Stop listening':'Ask by voice'}</Button>}
            </div>
          </form>
          {reply && <div tabIndex={-1} ref={answerRef} className="reader-answer">
            <p>{reply}</p>
            <Button icon="play" disabled={restricted} onClick={()=>speakSelection(reply)}>Repeat answer</Button>
          </div>}
          {!sensitive && <Button icon="memory" onClick={()=>{
            const value=reply||text;
            if (value.length>400) { report('Use a shorter passage of up to 400 characters.'); return; }
            if (confirm(rehearsal?'Save this in practice memory until you exit?':'Save this text in Remember on this device? Anyone using Riri can read saved notes.')) report(remember('',value).message);
          }}>{reply?'Save answer in Remember':'Save short reading in Remember'}</Button>}
        </Card>

        {!rehearsal&&!sensitive && <Card>
          {destination===null?<Button icon="route" onClick={()=>{cancelRead();setDestination(visit.place);}}>Review a destination</Button>:
            <div className="suggest">
              <p>{visit.place?'Check this suggested place before using it.':'Enter the destination to review.'}</p>
              <p>{[visit.day,visit.time].filter(Boolean).join(' · ')}</p>
              <Field label="Destination" value={destination} onChange={v=>setDestination(v.slice(0,100))}/>
              <Button kind="primary" disabled={!destination.trim()} onClick={()=>reviewRoute(destination)}>Confirm &amp; open Routes</Button>
              {destination.trim().toLowerCase()==='lotus clinic' &&
                <Button onClick={()=>navigate('/trip?stage=route')}>Use fictional sample map</Button>}
              <Button onClick={()=>setDestination(null)}>Cancel</Button>
            </div>}
        </Card>}
        <More title="Check accuracy (character error rate)">
          <p className="small muted">Type the original text. Compare up to 2,000 characters at a time.</p>
          <textarea className="textarea" rows={3} value={reference} maxLength={2000} onChange={e=>setReference(e.target.value)} aria-label="Reference text"/>
          {reference.trim() && <Big>{text.length>2000?'Use a smaller section.':'CER '+(cer(reference.replace(/\s+/g,' '),text.replace(/\s+/g,' '))*100).toFixed(1)+'%'}</Big>}
        </More>
      </>}
      {!rehearsal&&<More title={'Saved corrections ('+Object.keys(fixes).length+')'}>
        <p>Only corrections you choose to remember are stored on this device.</p>
        {Object.entries(fixes).map(([a,b])=><p key={a}>{a} → {b}</p>)}
        <Button kind="danger" onClick={clearFixes}>Clear saved corrections</Button>
      </More>}
      {!hasText && <Note>Scans run offline. Riri uses Tesseract for English and Hindi print, and PaddleOCR for handwriting, Tamil and Telugu. Photos are discarded after reading.</Note>}
    </Screen>
  );
}
