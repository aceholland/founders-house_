import { useEffect, useRef, useSyncExternalStore } from 'react';
import { announce, onStopAll, repeatLast, stopAll } from './feedback';
import { navigate } from './nav';
import { getProfile } from './profile';
import { parseCommand } from './router';
import { isSpeaking, listen, Listener, setBackgroundListener, speak } from './speech';
import { toolById } from './tools';

/*
 * Voice control for blind users: with "Voice control" on, Guide listens continuously and every
 * screen can be operated by speaking. Each screen registers its own commands and announces
 * itself; global commands (open a tool, back, home, stop, repeat, help) always work.
 * Text heard while Guide itself is speaking is ignored, so it never reacts to its own voice.
 */

export interface VoiceAction { say: string[]; run: (rest: string) => void }

interface Layer { title: string; actions: VoiceAction[] }
const stack: Layer[] = [];
const top = (): Layer => stack[stack.length - 1] ?? { title: '', actions: [] };

export function norm(t: string) {
  return t.toLowerCase().replace(/[.,!?।]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Finds the first action whose phrase starts the utterance (or appears in it); returns the rest. */
export function matchAction(text: string, actions: VoiceAction[]): { action: VoiceAction; rest: string } | null {
  const t = norm(text);
  let best: { action: VoiceAction; rest: string; len: number } | null = null;
  for (const a of actions) for (const phrase of a.say) {
    const p = norm(phrase);
    let rest: string | null = null;
    if (t === p) rest = '';
    else if (t.startsWith(`${p} `)) rest = t.slice(p.length + 1);
    else if (p.includes(' ') || /[\u0900-\u097F]/.test(p)) { const i = t.indexOf(p); if (i >= 0) rest = t.slice(i + p.length).trim(); }
    if (rest !== null && (!best || p.length > best.len)) best = { action: a, rest, len: p.length };
  }
  return best ? { action: best.action, rest: best.rest } : null;
}

export function runCommand(text: string): string {
  const cmd = parseCommand(text);
  switch (cmd.kind) {
    case 'stop': stopAll(); return 'Stopped everything.';
    case 'repeat': repeatLast(); return 'Repeating the last alert.';
    case 'sos': window.dispatchEvent(new CustomEvent('guide:sos')); return 'Opening help.';
    case 'home': navigate('/'); return 'Home.';
    case 'settings': navigate('/settings'); return 'Opening settings.';
    case 'open': {
      const tool = toolById(cmd.tool)!;
      const q = cmd.query ? `?q=${encodeURIComponent(cmd.query)}` : (['guide', 'sound'].includes(tool.id) || (tool.id === 'control' && /^(start|enable|turn on) /.test(norm(text)))) ? '?auto=1' : '';
      navigate(`/${tool.id}${q}`);
      return `Opening ${tool.title}.`;
    }
    default: return 'Sorry, I did not catch that. Say "help" to hear what you can say.';
  }
}

const GLOBAL_HELP = 'Anywhere you can say: open guide, describe, read, sound alerts, talk, routes, braille, go back, go home, repeat, help me, or stop.';

/** Handles one spoken or typed utterance. Returns the reply. */
export function handleUtterance(text: string): string {
  const t = norm(text);
  if (!t) return '';
  if (/^(?:do not|don't|never|no)\s/.test(t)) return 'Sorry, please say the action you want.';
  if (/^(help|what can i say|commands|मदद चाहिए|क्या बोलूं)$/.test(t)) {
    const screen = top();
    const local = screen.actions.map((a) => a.say[0]).slice(0, 8).join(', ');
    const msg = `${screen.title ? `${screen.title}. ` : ''}${local ? `Here you can say: ${local}. ` : ''}${GLOBAL_HELP}`;
    announce(msg);
    return msg;
  }
  if (/^(go back|back|पीछे|वापस)$/.test(t)) { navigate('/'); return 'Back.'; }
  if (/^(stop|stop everything|stop listening|रुको|बंद करो)$/.test(t)) { stopAll(); return 'Stopped everything.'; }
  let hit: ReturnType<typeof matchAction> = null;
  for (let i = stack.length - 1; i >= 0 && !hit; i--) hit = matchAction(t, stack[i].actions);
  if (hit) { hit.action.run(hit.rest); return ''; }
  const reply = runCommand(text);
  if (reply.startsWith('Sorry')) announce(reply);
  else if (!reply.startsWith('Opening') && !reply.startsWith('Stopped')) announce(reply);
  return reply;
}

/** Registers a screen's voice commands while it is open, and announces the screen if voice control is on. */
export function useVoiceActions(title: string, actions: VoiceAction[]) {
  const ref = useRef(actions);
  ref.current = actions;
  useEffect(() => {
    const layer: Layer = { title, actions: ref.current.map((a, i) => ({ say: a.say, run: (rest) => ref.current[i]?.run(rest) })) };
    stack.push(layer);
    if (title && state.on && getProfile().speech) {
      const hints = ref.current.slice(0, 3).map((a) => a.say[0]).join(', ');
      speak(`${title}.${hints ? ` Say ${hints}, or help.` : ''}`, { interrupt: true });
    }
    return () => { const i = stack.indexOf(layer); if (i >= 0) stack.splice(i, 1); };
  }, [title]);
}

/* -------------------- Continuous voice mode -------------------- */

interface VoiceState { on: boolean; heard: string; error: string }
let state: VoiceState = { on: false, heard: '', error: '' };
const listeners = new Set<() => void>();
function set(p: Partial<VoiceState>) { state = { ...state, ...p }; listeners.forEach((l) => l()); }
export function useVoiceState(): VoiceState { return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => state); }

let rec: Listener | null = null;
let quietUntil = 0;
let paused = false;

export function startVoiceControl() {
  if (state.on || document.hidden) return;
  set({ on: true, error: '' });
  setBackgroundListener({
    pause: () => { if (state.on && rec) { paused = true; rec.stop(); rec = null; } },
    resume: () => { if (state.on && paused) { paused = false; begin(); } }
  });
  begin();
}

function begin() {
  set({ heard: 'Preparing offline speech…' });
  rec = listen({
    background: true,
    onStatus: (heard) => {
      set({ heard });
      if (heard === 'Listening' && getProfile().speech) void speak('Listening. Say help for commands.', { interrupt: true });
    },
    continuous: true,
    onText: (text, final) => {
      if (isSpeaking() || Date.now() < quietUntil) return; // never react to our own speech
      set({ heard: text });
      if (final) { quietUntil = Date.now() + 600; handleUtterance(text); }
    },
    onError: (m) => { set({ error: m, on: false }); rec = null; },
    onEnd: () => { if (state.on && !paused) set({ on: false }); }
  });
}

export function stopVoiceControl() { paused = false; setBackgroundListener(null); rec?.stop(); rec = null; set({ on: false, heard: '' }); }

onStopAll(stopVoiceControl);
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopVoiceControl();
});
