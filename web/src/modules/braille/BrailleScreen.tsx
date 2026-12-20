import { useEffect, useMemo, useRef, useState } from 'react';
import { feedback, lastAlert, onStopAll, stopAll, useAlertLog } from '../../core/feedback';
import { canVibrate, vibrate } from '../../core/haptics';
import { navigate, useRoute } from '../../core/nav';
import { speak } from '../../core/speech';
import { tone } from '../../core/spatial';
import { Button, Card, Note, Screen, Segmented, Toggle } from '../../ui/kit';
import { BrailleCell, dotsOf, translate, unicodeBraille } from './braille';
import { brailleInput, clearBrailleInput, useTactilePlayback, wordBounds, wordNeighbor } from './tactile';
import { useVoiceActions } from '../../core/voice';

/*
 * Braille output (sections 5 and 9.5), after V-Braille: the screen is split into six zones laid
 * out like a Braille cell; touching a zone with a raised dot vibrates. Cells can also be sent as
 * a vibration sequence. English uncontracted and Hindi Bharati Braille.
 */

const ZONE_DOT = [1, 4, 2, 5, 3, 6]; // grid order: left column dots 1-3, right column dots 4-6

export function BrailleScreen() {
  const { params } = useRoute();
  const recent = useAlertLog();
  useEffect(() => onStopAll(() => setReader(false)), []);
  const [text, setText] = useState(() => brailleInput() ?? params.get('text') ?? lastAlert()?.message ?? 'Hello');
  useEffect(clearBrailleInput, []);
  const [pace,setPace] = useState<'slow'|'normal'|'quick'>('normal');
  const playback = useTactilePlayback();
  const [index, setIndex] = useState(0);
  const [reader, setReader] = useState(false);
  useEffect(() => { playback.stop(); }, [text,pace,reader]);
  const [sound, setSound] = useState(!canVibrate());
  const cells = useMemo(() => translate(text).filter((c) => c.kind !== 'unsupported' || c.label), [text]);
  const cell: BrailleCell | undefined = cells[Math.min(index, cells.length - 1)];
  const dotMs = {slow:140, normal:80, quick:55}[pace];
  const bounds = wordBounds(cells,index);
  const vibrateWord = () => {
    if (bounds) playback.play(cells.slice(bounds.start,bounds.end),dotMs,i=>setIndex(bounds.start+i));
  };
  const vibrateCell = () => playback.play(cell ? [cell] : [],dotMs);
  const word = (step:-1|1) => {
    const target = wordNeighbor(cells,index,step);
    if (target !== undefined) go(target-index);
  };

  const go = (d: number) => {
    playback.stop();
    const i = Math.max(0, Math.min(cells.length - 1, index + d));
    setIndex(i);
    if (!feedback.current) vibrate([25]);
    if (!reader) speak(cells[i]?.label ?? '', { interrupt: true });
  };

  useVoiceActions('Braille', [
    { say: ['exit reader', 'close reader'], run: () => setReader(false) },
    { say: ['next', 'next cell'], run: () => go(1) },
    { say: ['previous', 'previous cell'], run: () => go(-1) },
    { say: ['next word','अगला शब्द'], run: () => word(1) },
    { say: ['previous word','पिछला शब्द'], run: () => word(-1) },
    { say: ['first cell'], run: () => go(-index) },
    { say: ['vibrate word','पूरा शब्द'], run: vibrateWord },
    { say: ['vibrate', 'vibrate cell'], run: vibrateCell },
    { say: ['end vibration'], run:playback.stop },
    { say: ['slower vibration'], run:()=>setPace('slow') },
    { say: ['faster vibration'], run:()=>setPace('quick') },
    { say: ['last alert', 'use last alert'], run: () => { const a = lastAlert(); if (a) { setText(a.message); setIndex(0); } } },
    { say: ['braille for', 'write', 'type'], run: (rest) => { if (rest) { setText(rest); setIndex(0); } } },
    { say: ['touch reader', 'open reader'], run: () => setReader(true) }
  ]);
  if (reader && cell) return <TouchReader cell={cell} position={`${index + 1} of ${cells.length}`} sound={sound} onMove={go} onExit={() => setReader(false)} />;

  return (
    <Screen title="Braille" subtitle="Read by touch and vibration" tone="touch" icon="dots">
      <Card>
        <div className="field">
          <label htmlFor="btext">Text (English or Hindi)</label>
          <textarea id="btext" className="textarea" rows={2} value={text} onChange={(e) => { setText(e.target.value); setIndex(0); }} />
        </div>
        <div className="button-row">
          <Button kind="ghost" disabled={!recent.length} onClick={() => { const a = lastAlert(); if (a) { setText(a.message); setIndex(0); } }}>Use last alert</Button>
        </div>
        {recent.length > 1 && <details className="more">
          <summary>Recent alerts</summary>
          <div className="stack">{recent.slice(0, 5).map((entry, i) =>
            <Button key={entry.at + '-' + i} onClick={() => { setText(entry.message); setIndex(0); }}>{entry.message}</Button>
          )}</div>
        </details>}
      </Card>

      <Card>
        <p className="braille-line" aria-label={`Braille: ${text}`}>
          {cells.map((c, i) => (
            <button key={i} aria-current={i===index?'true':undefined} className={`bcell-mini ${i === index ? 'on' : ''}`} onClick={() => { playback.stop(); setIndex(i); speak(c.label, { interrupt: true }); }} aria-label={c.label}>
              {c.kind === 'unsupported' ? '?' : c.kind === 'space' ? '\u00a0' : unicodeBraille(c.mask)}
            </button>
          ))}
        </p>
        {cell && (
          <div className="bcell-focus">
            <CellView mask={cell.mask} />
            <div>
              <p className="row-label">{cell.label}</p>
              <p className="muted small">Dots {dotsOf(cell.mask).join(', ') || 'none'} · cell {index + 1} of {cells.length}</p>
            </div>
          </div>
        )}
        <div className="button-row">
          <Button icon="back" onClick={() => go(-1)} label="Previous cell" />
          <Button icon="chevron" onClick={() => go(1)} label="Next cell" />
          <Button icon="wave" onClick={vibrateCell} disabled={!canVibrate() || !cell}>Vibrate cell</Button>
          <Button icon="wave" onClick={vibrateWord} disabled={!canVibrate() || !bounds}>Vibrate word</Button>
        </div>
        <div className="button-row">
          <Button onClick={()=>word(-1)} disabled={wordNeighbor(cells,index,-1)===undefined}>Previous word</Button>
          <Button onClick={()=>word(1)} disabled={wordNeighbor(cells,index,1)===undefined}>Next word</Button>
        </div>
        <Segmented label="Vibration speed" value={pace} onChange={setPace}
          options={[{value:'slow',label:'Slow'},{value:'normal',label:'Normal'},{value:'quick',label:'Quick'}]}/>
        {playback.status && <p role="status">{playback.status}</p>}
        {playback.playing && <Button kind="danger" onClick={playback.stop}>End vibration</Button>}
      </Card>

      <Card>
        <Toggle label="Also play a tone on raised dots" hint={canVibrate() ? 'Useful for practice' : 'This device cannot vibrate, so tones are used'} checked={sound} onChange={setSound} />
        <Button kind="primary" big icon="hand" onClick={() => setReader(true)} disabled={!cell}>Open touch reader</Button>
        <p className="muted small">Full screen, six zones like a Braille cell (dots 1-2-3 on the left, 4-5-6 on the right). Slide a finger: raised dots buzz. Swipe left or right for the next cell, swipe down to exit.</p>
      </Card>

      <Note>Vibration pattern: each of the six dot positions is a pulse, long for raised and a short tick for flat, with a pause between cells. Bharati Braille follows the NIEPVD 2.1 chart; please verify with a Braille teacher.</Note>
    </Screen>
  );
}

function CellView({ mask, big }: { mask: number; big?: boolean }) {
  return (
    <span className={`cellview ${big ? 'big' : ''}`} aria-hidden>
      {ZONE_DOT.map((d) => <span key={d} className={`cdot ${mask & (1 << (d - 1)) ? 'on' : ''}`} />)}
    </span>
  );
}

function TouchReader({ cell, position, sound, onMove, onExit }: { cell: BrailleCell; position: string; sound: boolean; onMove: (d: number) => void; onExit: () => void }) {
  const lastZone = useRef<number | null>(null);
  const startPt = useRef<{ x: number; y: number; t: number } | null>(null);

  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => { panel.current?.focus(); }, []);

  const zoneAt = (x: number, y: number, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const col = x - r.left < r.width / 2 ? 0 : 1;
    const row = Math.min(2, Math.max(0, Math.floor(((y - r.top) / r.height) * 3)));
    return row * 2 + col;
  };

  const feel = (x: number, y: number, el: HTMLElement) => {
    const z = zoneAt(x, y, el);
    if (z === lastZone.current) return;
    lastZone.current = z;
    const dot = ZONE_DOT[z];
    if (!feedback.current && (cell.mask & (1 << (dot - 1)))) { vibrate([45]); if (sound) tone(0, { freq: 520 + dot * 60, ms: 60, volume: 0.15 }); }
  };

  return (
    <div className="touch-reader" role="application" ref={panel} tabIndex={-1}
      onKeyDown={e => {
        if (e.key === 'Escape') onExit();
        if (e.key === 'ArrowLeft') onMove(-1);
        if (e.key === 'ArrowRight') onMove(1);
      }}
      onPointerCancel={() => { startPt.current = null; lastZone.current = null; }}
      aria-label={`Touch reader. ${cell.label}. ${position}. Swipe left or right to move, down to exit.`}
      onPointerDown={(e) => { startPt.current = { x: e.clientX, y: e.clientY, t: Date.now() }; lastZone.current = null; feel(e.clientX, e.clientY, e.currentTarget); }}
      onPointerMove={(e) => { if (e.buttons || e.pointerType === 'touch') feel(e.clientX, e.clientY, e.currentTarget); }}
      onPointerUp={(e) => {
        const s = startPt.current; startPt.current = null;
        if (!s) return;
        const dx = e.clientX - s.x, dy = e.clientY - s.y;
        if (Date.now() - s.t < 600 && Math.abs(dx) > 80 && Math.abs(dx) > Math.abs(dy) * 1.5) onMove(dx < 0 ? 1 : -1);
        else if (Date.now() - s.t < 600 && dy > 120 && Math.abs(dy) > Math.abs(dx) * 1.5) onExit();
      }}>
      {ZONE_DOT.map((d) => <div key={d} className={`zone ${cell.mask & (1 << (d - 1)) ? 'raised' : ''}`}><span>{d}</span></div>)}
      <div className="reader-info" style={{ maxWidth: 'calc(100% - 1rem)', gap: 6, padding: 6, flexWrap: 'wrap', justifyContent: 'center', width: 'max-content', background: '#1c191b' }}
        onPointerDown={e => e.stopPropagation()} onPointerMove={e => e.stopPropagation()}>
        <button className="icon-btn" onClick={() => onMove(-1)} aria-label="Previous cell">←</button>
        <span aria-live="polite">{position}</span>
        <button className="icon-btn" onClick={() => onMove(1)} aria-label="Next cell">→</button>
        <button className="btn btn-secondary" onClick={onExit}>Exit</button>
        <button className="btn blush" onClick={() => { stopAll(); navigate('/stopped'); }}>Stop all</button>
        <button className="btn btn-secondary" onClick={() => { onExit(); window.dispatchEvent(new CustomEvent('guide:sos')); }}>Help</button>
      </div>
    </div>
  );
}
