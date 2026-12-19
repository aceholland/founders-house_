import { useEffect, useRef, useState } from 'react';
import { announce, onStopAll } from '../../core/feedback';
import { grabFrame, useCamera } from '../../core/camera';
import { cer, imageFileToCanvas, OcrLang, OcrResult, OcrWord, recognize } from '../../core/ocr';
import { getProfile } from '../../core/profile';
import { navigate } from '../../core/nav';
import { canListen, listen, speak, stopSpeaking } from '../../core/speech';
import { Big, Button, Card, More, Note, Pill, Screen, Segmented } from '../../ui/kit';
import { useVoiceActions } from '../../core/voice';

/*
 * Reading aid (sections 2.3 and 9.2 V3): printed text first, handwriting marked beta, a
 * confidence level for every word, and correction of a misread word (typed or by voice). The
 * corrections are remembered and applied to later reads.
 */

const CORR_KEY = 'guide.ocrfix.v1';
function loadCorrections(): Record<string, string> { try { return JSON.parse(localStorage.getItem(CORR_KEY) ?? '{}'); } catch { return {}; } }

function applyCorrections(words: OcrWord[], fixes: Record<string, string>): OcrWord[] {
  return words.map((w) => (fixes[w.text] ? { ...w, text: fixes[w.text], confidence: Math.max(w.confidence, 90) } : w));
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
  const fixes = useRef(loadCorrections());
  const lineIndex = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);

  const request = useRef(0);
  useEffect(() => {
    const stop = () => { request.current++; setReading(false); setBusy(false); stopSpeaking(); };
    const off = onStopAll(stop);
    return () => { off(); stop(); };
  }, []);

  const run = async (canvas: HTMLCanvasElement, id: number) => {
    if (id !== request.current) return;
    setBusy(true); setError(''); setSelected(null);
    announce('Reading. Hold still.');
    try {
      const r = await recognize(canvas, lang);
      if (id !== request.current) return;
      const w = applyCorrections(r.words, fixes.current);
      setResult(r); setWords(w);
      lineIndex.current = 0;
      if (!w.length) {
        const message = 'No text found. Move closer and use brighter light.';
        setError(message);
        announce(message);
      }
      else {
        const low = w.filter((x) => x.confidence < 60).length;
        announce(`${w.length} words found${low ? `, ${low} uncertain` : ''}. Reading now.`);
        if (getProfile().speech) setTimeout(() => { if (id === request.current) readAll(w); }, 600);
      }
    } catch {
      if (id !== request.current) return;
      const message = 'Reading failed. Check offline files and try again.';
      setError(message);
      announce(message);
    } finally { if (id === request.current) setBusy(false); }
  };

  const capture = async () => {
    if (busy || cam.pending) return;
    setError('');
    if (!cam.running && !(await cam.start())) return;
    const v = cam.videoRef.current;
    if (!v?.srcObject) return;
    try { await run(grabFrame(v, 2000), ++request.current); }
    catch { setError('Check the camera picture and try again.'); }
  };

  const fromFile = async (f: File | undefined) => {
    if (!f) return;
    cam.stop();
    const id = ++request.current;
    setBusy(true); setError(''); setSelected(null);
    try {
      if (f.type === 'text/plain' || /\.txt$/i.test(f.name)) {
        const t = await f.text();
        if (id !== request.current) return;
        setWords(t.split(/\n/).flatMap((line, li) => line.split(/\s+/).filter(Boolean).map((text) => ({ text, confidence: 100, x0: 0, y0: 0, x1: 0, y1: 0, line: li }))));
        lineIndex.current = 0;
        setResult(null);
        if (!t.trim()) setError('The selected document is empty.');
      } else await run(await imageFileToCanvas(f), id);
    } catch { if (id === request.current) setError('Could not read that file. Choose a photo or a plain text document.'); }
    finally { if (id === request.current) setBusy(false); }
  };

  const readAll = (w = words) => {
    stopSpeaking();
    setReading(true);
    const lines = linesOf(w);
    const done = lines.map((l, i) => speak(l, { force: true, lang: lang === 'hin' ? 'hi-IN' : undefined, interrupt: i === 0 }));
    void Promise.all(done).then(() => setReading(false));
  };

  const step = (dir: 1 | -1) => {
    const lines = linesOf(words);
    if (!lines.length) return;
    lineIndex.current = Math.min(lines.length - 1, Math.max(0, lineIndex.current + dir));
    speak(lines[lineIndex.current], { force: true, interrupt: true, lang: lang === 'hin' ? 'hi-IN' : undefined });
  };

  const saveFix = () => {
    if (selected === null || !fix.trim()) return;
    const original = result?.words[selected]?.text ?? words[selected].text;
    fixes.current = { ...fixes.current, [original]: fix.trim() };
    localStorage.setItem(CORR_KEY, JSON.stringify(fixes.current));
    setWords((w) => w.map((x, i) => (i === selected ? { ...x, text: fix.trim(), confidence: 95 } : x)));
    announce(`Corrected to ${fix.trim()}. I will remember this.`);
    setSelected(null); setFix('');
  };

  const sayFix = () => {
    listen({ onText: (t) => setFix(t), onError: setError });
  };

  useVoiceActions('Read', [
    { say: ['read this', 'read page', 'read', 'scan', 'पढ़ो'], run: () => void capture() },
    { say: ['open camera', 'camera'], run: () => void cam.start('environment') },
    { say: ['read aloud', 'read again', 'again'], run: () => readAll() },
    { say: ['next line', 'next'], run: () => step(1) },
    { say: ['previous line', 'previous'], run: () => step(-1) },
    { say: ['pause', 'stop reading'], run: () => { stopSpeaking(); setReading(false); } },
    { say: ['hindi'], run: () => setLang('hin') },
    { say: ['english'], run: () => setLang('eng') },
    { say: ['handwriting'], run: () => setKind('hand') },
    { say: ['printed'], run: () => setKind('print') }
  ]);

  const meanConf = words.length ? Math.round(words.reduce((s, w) => s + w.confidence, 0) / words.length) : 0;
  const fullText = linesOf(words).join('\n');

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
          {!cam.running && <div className="camera-idle"><p role="status">{cam.pending || 'Hold the page flat, about 25 cm away, with good light.'}</p></div>}
        </div>
      </Card>

      {(cam.error || error) && <div role="alert"><Note kind="warn">{error || cam.error}</Note></div>}

      <div className="button-row">
        {!cam.pending && <Button kind="primary" big icon="camera" onClick={capture} disabled={busy}>{busy ? 'Reading…' : cam.running ? 'Read again' : 'Scan page'}</Button>}
        {(cam.running || cam.pending) && <Button icon="stop" kind="danger" onClick={() => { request.current++; cam.stop(); setBusy(false); }}>{cam.running ? 'Stop camera' : 'Cancel'}</Button>}
        {!cam.pending && <Button icon="download" onClick={() => fileInput.current?.click()} disabled={busy}>Photo or text file</Button>}
        <input ref={fileInput} type="file" accept="image/*,text/plain" hidden onChange={(e) => { void fromFile(e.target.files?.[0]); e.target.value = ''; }} />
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
                  onClick={() => { setSelected(i); setFix(w.text); speak(w.text, { force: true, interrupt: true }); }}
                  aria-label={`${w.text}, confidence ${Math.round(w.confidence)} percent. Tap to correct.`}>{w.text}</button>
              </span>
            ))}
          </p>
          <p className="muted small">Underlined words are uncertain. Tap a word to hear it and correct it.</p>
          {selected !== null && (
            <div className="cal-row">
              <div className="field"><label htmlFor="fix">Correct “{words[selected].text}” to</label><input id="fix" value={fix} onChange={(e) => setFix(e.target.value)} autoFocus /></div>
              <Button kind="primary" onClick={saveFix}>Save</Button>
              {canListen() && <Button icon="mic" onClick={sayFix} label="Say the correction" />}
            </div>
          )}
          <div className="button-row">
            {reading ? <Button icon="pause" onClick={() => { stopSpeaking(); setReading(false); }}>Pause</Button> : <Button icon="play" onClick={() => readAll()}>Read aloud</Button>}
            <Button icon="back" onClick={() => step(-1)} label="Previous line" />
            <Button icon="chevron" onClick={() => step(1)} label="Next line" />
            <Button icon="dots" onClick={() => navigate(`/braille?text=${encodeURIComponent(fullText.slice(0, 400))}`)}>Braille</Button>
          </div>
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
