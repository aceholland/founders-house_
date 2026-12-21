import { useEffect, useRef, useState } from 'react';
import { announce, onStopAll } from '../../core/feedback';
import { grabFrame, useCamera } from '../../core/camera';
import { cer, imageFileToCanvas, OcrLang, OcrResult, OcrWord, recognize } from '../../core/ocr';
import { navigate } from '../../core/nav';
import { canListen, listen, speak, stopSpeaking } from '../../core/speech';
import { Big, Button, Card, More, Note, Pill, Screen, Segmented } from '../../ui/kit';
import { useVoiceActions } from '../../core/voice';
import { ownResource, ResourceOwner } from '../../core/resources';
import { getProfile } from '../../core/profile';
import { extractVisit } from '../trip/visit';
import { reviewRoute } from '../routes/destination';

/*
 * Reading aid (sections 2.3 and 9.2 V3): printed text first, handwriting marked beta, a
 * confidence level for every word, and correction of a misread word (typed or by voice). The
 * corrections are remembered and applied to later reads.
 */

const CORR_KEY = 'guide.ocrfix.v1';
function loadCorrections(): Record<string, string> { try { return JSON.parse(localStorage.getItem(CORR_KEY) ?? '{}'); } catch { return {}; } }

function applyCorrections(words: OcrWord[], fixes: Record<string, string>): OcrWord[] {
  return words.map((w) => (typeof fixes[w.text] === 'string' && fixes[w.text] ? { ...w, text: fixes[w.text], confidence: Math.max(w.confidence, 90) } : w));
}

function linesOf(words: OcrWord[]): string[] {
  const lines: string[][] = [];
  words.forEach((w) => { (lines[w.line] ??= []).push(w.text); });
  return lines.filter(Boolean).map((l) => l.join(' '));
}

export function ReadScreen() {
  const cam = useCamera('environment');
  const [lang, setLang] = useState<OcrLang>('eng');
  const [kind, setKind] = useState<'print' | 'hand'>('print');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<OcrResult | null>(null);
  const [words, setWords] = useState<OcrWord[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [fix, setFix] = useState('');
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const [reference, setReference] = useState('');
  const [destination, setDestination] = useState<string | null>(null);
  const scan = useRef<ResourceOwner | null>(null);
  const delayedRead = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cancelRead = () => {
    if (delayedRead.current !== undefined) {
      clearTimeout(delayedRead.current);
      delayedRead.current = undefined;
      scan.current?.release();
    }
    stopSpeaking(); setReading(false);
  };
  const fixes = useRef(loadCorrections());
  const lineIndex = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => onStopAll(() => {
    scan.current?.release(); cancelRead(); setBusy(false);
    setSelected(null); setFix(''); setDestination(null);
  }), []);
  useEffect(() => () => { scan.current?.release(); clearTimeout(delayedRead.current); stopSpeaking(); }, []);

  const begin = () => {
    const owner = ownResource('document', { exclusive: true });
    scan.current = owner;
    cancelRead(); setFix(''); setResult(null); setWords([]);
    setReference(''); setDestination(null); lineIndex.current = 0;
    setBusy(true); setError(''); setSelected(null);
    owner.cleanup(() => { clearTimeout(delayedRead.current); delayedRead.current = undefined; setBusy(false); });
    return owner;
  };

  const run = async (canvas: HTMLCanvasElement, owner = begin()) => {
    if (!owner.active) return;
    announce('Reading. Hold still.');
    try {
      const r = await recognize(canvas, lang);
      if (!owner.active) return;
      const w = applyCorrections(r.words, fixes.current);
      setResult(r); setWords(w);
      lineIndex.current = 0;
      if (!w.length) announce('I could not find any text. Move closer and make sure there is light.');
      else {
        const low = w.filter((x) => x.confidence < 60).length;
        announce(`${w.length} words found${low ? `, ${low} uncertain` : ''}.`);
        if (getProfile().speech) {
          delayedRead.current = setTimeout(() => {
            if (owner.active && getProfile().speech) readAll(w);
            owner.release();
          }, 900);
        }
      }
    } catch (e: any) {
      if (!owner.active) return;
      setError(`Reading failed: ${e?.message ?? e}`);
    }
    if (!delayedRead.current) owner.release();
    setBusy(false);
  };

  const capture = async () => {
    const v = cam.videoRef.current;
    if (!cam.running || !v) { await cam.start('environment'); return; }
    await run(grabFrame(v, 2000));
  };

  const fromFile = async (f: File | undefined) => {
    if (!f) return;
    const owner = begin();
    try {
      if (f.type === 'text/plain' || /\.txt$/i.test(f.name)) {
        const t = await f.text();
        if (!owner.active) return;
        setWords(t.split(/\n/).flatMap((line, li) => line.split(/\s+/).filter(Boolean).map(text =>
          ({ text, confidence: 100, x0: 0, y0: 0, x1: 0, y1: 0, line: li }))));
        owner.release();
        return;
      }
      const image = await imageFileToCanvas(f);
      if (owner.active) await run(image, owner);
    } catch (e: any) {
      if (owner.active) setError(e.message);
      owner.release();
    }
  };

  const readAll = (w = words) => {
    cancelRead();
    setReading(true);
    const lines = linesOf(w);
    const done = lines.map((l, i) => speak(l, { force: true, lang: lang === 'hin' ? 'hi-IN' : undefined, interrupt: i === 0 }));
    void Promise.all(done).then(() => setReading(false));
  };

  const step = (dir: 1 | -1) => {
    cancelRead();
    const lines = linesOf(words);
    if (!lines.length) return;
    lineIndex.current = Math.min(lines.length - 1, Math.max(0, lineIndex.current + dir));
    speak(lines[lineIndex.current], { force: true, interrupt: true, lang: lang === 'hin' ? 'hi-IN' : undefined });
  };

  const saveFix = () => {
    if (selected === null || !words[selected] || !fix.trim()) return;
    const original = result?.words[selected]?.text ?? words[selected].text;
    fixes.current = { ...fixes.current, [original]: fix.trim() };
    try { localStorage.setItem(CORR_KEY, JSON.stringify(fixes.current)); }
    catch { setError('Correction applied for this session only.'); }
    setWords((w) => w.map((x, i) => (i === selected ? { ...x, text: fix.trim(), confidence: 95 } : x)));
    announce(`Corrected to ${fix.trim()}.`);
    setDestination(null);
    setSelected(null); setFix('');
  };

  const sayFix = () => {
    listen({ onText: (t) => setFix(t), onError: setError });
  };

  const voiceRead = async () => {
    if (busy) return;
    const owner = ownResource('document-capture', { exclusive: true });
    if (!cam.videoRef.current?.srcObject && !await cam.start('environment')) { owner.release(); return; }
    if (!owner.active) return;
    owner.release();
    const v = cam.videoRef.current;
    if (v?.srcObject && v.videoWidth) await run(grabFrame(v, 2000));
  };
  useVoiceActions('Read', [
    { say: ['read this', 'read page', 'read', 'scan', 'पढ़ो'], run: () => void voiceRead() },
    { say: ['open camera', 'camera'], run: () => void cam.start('environment') },
    { say: ['read aloud', 'read again', 'again'], run: () => readAll() },
    { say: ['next line', 'next'], run: () => step(1) },
    { say: ['previous line', 'previous'], run: () => step(-1) },
    { say: ['pause', 'stop reading'], run: cancelRead },
    { say: ['hindi'], run: () => setLang('hin') },
    { say: ['english'], run: () => setLang('eng') },
    { say: ['handwriting'], run: () => setKind('hand') },
    { say: ['printed'], run: () => setKind('print') }
  ]);

  const meanConf = words.length ? Math.round(words.reduce((s, w) => s + w.confidence, 0) / words.length) : 0;
  const fullText = linesOf(words).join('\n');
  const visit = extractVisit(fullText);

  return (
    <Screen title="Read" subtitle="Printed text and notes, read aloud" tone="visual" icon="book">
      <Card>
        <div className="row-wrap">
          <Segmented label="Text type" value={kind} onChange={setKind} options={[{ value: 'print', label: 'Printed' }, { value: 'hand', label: 'Handwriting (beta)' }]} />
          <Segmented label="Language" value={lang} onChange={setLang} options={[{ value: 'eng', label: 'English' }, { value: 'hin', label: 'हिन्दी' }, { value: 'eng+hin', label: 'Both' }]} />
        </div>
        {kind === 'hand' && <Note kind="warn">Handwriting is hard, especially Devanagari. Expect mistakes; check the confidence colours and correct words as you go.</Note>}
      </Card>

      <Card className="camera-card">
        <div className="camera">
          <video ref={cam.videoRef} playsInline muted aria-hidden />
          {!cam.running && <div className="camera-idle"><p>Hold the page flat, about 25 cm away, with good light.</p></div>}
        </div>
      </Card>

      {(cam.error || error) && <Note kind="warn">{cam.error || error}</Note>}

      <div className="button-row">
        <Button kind="primary" big icon="camera" onClick={capture} disabled={busy}>{busy ? 'Reading…' : cam.running ? 'Read this page' : 'Open camera'}</Button>
        <Button big icon="download" onClick={() => fileInput.current?.click()} disabled={busy}>Photo or text file</Button>
        <input ref={fileInput} type="file" accept="image/*,text/plain,.txt" hidden onChange={(e) => { void fromFile(e.target.files?.[0]); e.target.value = ''; }} />
        <Button icon="book" onClick={() => navigate('/trip')}>Use sample appointment</Button>
      </div>

      {words.length > 0 && (
        <Card>
          <div className="row-between">
            <h2 className="card-title">Text</h2>
            <Pill kind={meanConf >= 75 ? 'ok' : 'warn'}>Confidence {meanConf}%</Pill>
          </div>
          <p className="ocr-text" lang={lang === 'hin' ? 'hi' : 'en'}>
            {words.map((w, i) => (
              <span key={i}>
                {i > 0 && words[i - 1].line !== w.line ? <br /> : i > 0 ? ' ' : ''}
                <button className={`word ${w.confidence < 60 ? 'low' : w.confidence < 80 ? 'mid' : ''} ${selected === i ? 'sel' : ''}`}
                  onClick={() => { cancelRead(); setSelected(i); setFix(w.text); speak(w.text, { force: true, interrupt: true }); }}
                  aria-label={`${w.text}, confidence ${Math.round(w.confidence)} percent. Tap to correct.`}>{w.text}</button>
              </span>
            ))}
          </p>
          <p className="muted small">Underlined words are uncertain. Tap a word to hear it and correct it.</p>
          {selected !== null && words[selected] && (
            <div className="cal-row">
              <div className="field"><label htmlFor="fix">Correct “{words[selected].text}” to</label><input id="fix" value={fix} onChange={(e) => setFix(e.target.value)} autoFocus /></div>
              <Button kind="primary" onClick={saveFix}>Save</Button>
              {canListen() && <Button icon="mic" onClick={sayFix} label="Say the correction" />}
            </div>
          )}
          <div className="button-row">
            {reading ? <Button icon="pause" onClick={cancelRead}>Pause</Button> : <Button icon="play" onClick={() => readAll()}>Read aloud</Button>}
            <Button icon="back" onClick={() => step(-1)} label="Previous line" />
            <Button icon="chevron" onClick={() => step(1)} label="Next line" />
            <Button icon="dots" onClick={() => navigate(`/braille?text=${encodeURIComponent(fullText.slice(0, 400))}`)}>Braille</Button>
          </div>
          {destination === null ?
            <Button icon="route" onClick={() => { cancelRead(); setDestination(visit.place); }}>Review a destination</Button> :
            <div className="suggest">
              <p>{visit.place ? 'Check this suggested place before using it.' : 'I could not identify a place. Enter the destination.'}</p>
              <p>{[visit.day, visit.time].filter(Boolean).join(' · ')}</p>
              <div className="field"><label htmlFor="visit-place">Destination</label>
                <input id="visit-place" maxLength={100} value={destination} onChange={e => setDestination(e.target.value)} />
              </div>
              <Button kind="primary" disabled={!destination.trim()} onClick={() => reviewRoute(destination)}>Confirm &amp; open Routes</Button>
              {destination.trim().toLowerCase() === 'lotus clinic' &&
                <Button onClick={() => navigate('/trip?stage=route')}>Use fictional sample map</Button>}
              <Button onClick={() => setDestination(null)}>Cancel</Button>
            </div>}
        </Card>
      )}

      {words.length > 0 && (
        <More title="Check accuracy (character error rate)">
          <p className="muted small">Paste or type the true text to measure CER = (substitutions + deletions + insertions) / characters.</p>
          <textarea className="textarea" rows={3} value={reference} onChange={(e) => setReference(e.target.value)} aria-label="Reference text" />
          {reference.trim() && <Big>CER {(cer(reference.replace(/\s+/g, ' '), fullText.replace(/\s+/g, ' ')) * 100).toFixed(1)}%</Big>}
        </More>
      )}

      {!words.length && <Note>Text stays on this phone. Reading runs offline with Tesseract (English and Hindi).</Note>}
    </Screen>
  );
}
