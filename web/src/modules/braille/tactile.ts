import { useEffect, useRef, useState } from 'react';
import { feedback, onStopAll, useCaption } from '../../core/feedback';
import { canVibrate, stopVibration, vibrate } from '../../core/haptics';
import { navigate } from '../../core/nav';
import { ownResource, type ResourceOwner } from '../../core/resources';
import { type BrailleCell, vibrationPattern } from './braille';

// Transfer the selected words in memory only. No caption, name or student
// note should be placed in a navigation URL or browser history.
let pending: {text:string; until:number} | undefined;
export function openBraille(text:string) {
  pending = {text:text.slice(0,8000),until:Date.now()+15000};
  navigate('/braille');
}
export function brailleInput() { return pending && Date.now() < pending.until ? pending.text : undefined; }
export function clearBrailleInput() { pending = undefined; }
onStopAll(clearBrailleInput);

export function wordBounds(cells: BrailleCell[], index: number) {
  let start = Math.max(0, index);
  while (cells[start]?.kind === 'space') start++;
  if (!cells[start]) return;
  while (start > 0 && cells[start-1].kind !== 'space') start--;
  let end = start;
  while (end < cells.length && cells[end].kind !== 'space') end++;
  return {start,end};
}

export function wordNeighbor(cells: BrailleCell[], index: number, step: -1|1) {
  let i = index;
  if (step === 1) {
    while (i < cells.length && cells[i].kind !== 'space') i++;
    while (cells[i]?.kind === 'space') i++;
    return i < cells.length ? i : undefined;
  }
  if (cells[i]?.kind !== 'space') while (i > 0 && cells[i-1].kind !== 'space') i--;
  while (i > 0 && cells[i-1].kind === 'space') i--;
  return i > 0 ? wordBounds(cells,i-1)?.start : undefined;
}

/** A separate vibration call for each cell avoids platform pattern-length
 * limits. Touch or spoken Stop all and any new alert take precedence. */
export function useTactilePlayback() {
  const current = useRef<ResourceOwner | null>(null);
  const [status,setStatus] = useState('');
  const [playing,setPlaying] = useState(false);
  const {event} = useCaption();
  const stop = () => current.current?.release();
  useEffect(() => stop, []);
  useEffect(() => { if (event) stop(); }, [event]);

  function play(cells: BrailleCell[], dotMs = 80, onIndex?: (index:number) => void) {
    stop();
    if (!canVibrate()) { setStatus('Vibration unavailable on this device.'); return; }
    if (feedback.current) { setStatus('Wait for the active alert to finish.'); return; }
    if (!cells.length) { setStatus('Select a word first.'); return; }
    if (cells.some(c => c.kind === 'unsupported')) {
      setStatus('One or more characters have no supported cell. Choose another word.'); return;
    }
    const owner = current.current = ownResource('Braille playback', {exclusive:true});
    if (!owner.active) return;
    let timer = 0;
    owner.cleanup(() => {
      clearTimeout(timer);
      if (!feedback.current) stopVibration();
      setStatus(''); setPlaying(false);
    });
    let index = 0;
    setPlaying(true);
    const next = () => {
      if (!owner.active) return;
      if (feedback.current || index >= cells.length) { owner.release(); return; }
      const cell = cells[index];
      setStatus('Cell ' + (index+1) + ' of ' + cells.length + ' · ' + cell.label);
      onIndex?.(index);
      index++;
      const pulse = vibrationPattern([cell], dotMs);
      if (pulse.length) vibrate(pulse);
      timer = window.setTimeout(next, pulse.reduce((a,b) => a+b,0) || 700);
    };
    next();
  }
  return { play, stop, playing, status };
}
