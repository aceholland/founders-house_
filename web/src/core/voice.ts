import { useEffect, useRef, useSyncExternalStore } from 'react';
import { announce, onStopAll, pauseAll, repeatLast, stopAll } from './feedback';
import { navigate } from './nav';
import { getProfile } from './profile';
import { commandText, norm, parseCommand, type Command } from './router';
import { cancelTask, dispatchTask, getTask, startTask, taskToken, type TaskResult } from './task';
import { isSpeaking, listen, Listener, setBackgroundListener, speak } from './speech';
import { toolById } from './tools';
export { norm } from './router';

/*
 * Each screen registers its own actions. Resolve global safety commands first.
 * An open Ask dialog must not trigger actions on an obscured screen.
 */

export interface VoiceAction { say: string[]; run: (rest: string) => void }

interface Layer { title: string; actions: VoiceAction[] }
const stack: Layer[] = [];
const top = (): Layer => stack[stack.length - 1] ?? { title: '', actions: [] };

/** Only match whole phrases at the start of a command. The screen dispatcher
 * below decides whether a particular action accepts a trailing argument. */
export function matchAction(text: string, actions: VoiceAction[]): { action: VoiceAction; rest: string } | null {
  const t = commandText(text);
  let best: { action: VoiceAction; rest: string; len: number } | null = null;
  for (const action of actions) for (const phrase of action.say) {
    const p = norm(phrase);
    if (!p || (best && p.length <= best.len)) continue;
    if (t === p || t.startsWith(p + ' ')) best = { action, rest: t.slice(p.length).trim(), len: p.length };
    else if (t === 'यह ' + p && /[\u0900-\u097F]/.test(p)) best = { action, rest: '', len: p.length };
  }
  return best && { action: best.action, rest: best.rest };
}

const NO_CHOICE = 'Sorry, there is no current choice for that. Say the tool name.';
const GLOBAL_HELP = 'Say open Walk, describe, read, sound alerts, talk, routes, braille, plan my trip, scan and pay, go back, go home, repeat, help me, or stop.';

function finish(kind: TaskResult['kind'], summary: string) {
  dispatchTask({ ...taskToken(), type: 'finish', result: { kind, summary } });
  return summary;
}

function openTool(id: string, query?: string, practice = false) {
  const tool = toolById(id);
  if (!tool) return finish('unavailable', NO_CHOICE);
  // An Ask request opens the relevant tool. Only an explicit start action
  // on its screen may start a camera, microphone or location watch.
  const path = practice ? '/pay' : '/' + tool.id + (query ? '?q=' + encodeURIComponent(query) : '');
  navigate(path);
  return finish('opened', practice ? 'Opening practice checkout.' : 'Opening ' + tool.title + '.');
}

function execute(cmd: Command): string {
  switch (cmd.kind) {
    case 'stop': stopAll(); return 'Stopped everything.';
    case 'pause': pauseAll(); return 'Paused. Inputs are off.';
    case 'resume': {
      if (getTask().status !== 'paused') return 'Sorry, there is no paused task.';
      const resumed = dispatchTask({ ...taskToken(), type: 'resume' });
      return resumed.status === 'running' ? 'Say the tool name again to continue.' : NO_CHOICE;
    }
    case 'skip': {
      const current = getTask();
      if (current.status !== 'choosing' && current.status !== 'running') return NO_CHOICE;
      return dispatchTask({ ...taskToken(), type: 'skip' }).result?.summary ?? 'Skipped.';
    }
    case 'repeat': repeatLast(); return 'Repeating the last alert.';
    case 'reference': {
      const choice = getTask();
      if (choice.status !== 'choosing' || choice.owner !== 'ask' || !choice.allowOrdinal) return NO_CHOICE;
      const index = cmd.index ?? (choice.choices.length === 1 ? 0 : -1);
      const selected = dispatchTask({ ...taskToken(choice), type: 'select', index });
      return selected.activeChoice ? openTool(selected.activeChoice) : NO_CHOICE;
    }
    case 'choose': {
      if (getTask().status !== 'choosing' || getTask().owner !== 'ask') startTask('ask', 'Choose a tool');
      const options = cmd.options.map(id => ({ id, label: toolById(id)!.title }));
      const choice = dispatchTask({ ...taskToken(), type: 'choices', options });
      if (choice.status !== 'choosing') return NO_CHOICE;
      return (choice.allowOrdinal ? 'Choose ' : 'Say the name of a tool. Choose ') + options.map(o => o.label).join(' or ') + '.';
    }
    case 'unknown': {
      cancelTask();
      return cmd.unsupported ? 'Sorry, this build cannot do that. No action was taken.' : 'Sorry, I did not catch that. Say “help” for examples.';
    }
  }

  startTask('ask', cmd.kind === 'open' ? cmd.tool : cmd.kind);
  switch (cmd.kind) {
    case 'sos': window.dispatchEvent(new CustomEvent('guide:sos')); return finish('prepared', 'Opening help.');
    case 'home': navigate('/'); return finish('opened', 'Home.');
    case 'settings': navigate('/settings'); return finish('opened', 'Opening settings.');
    case 'howto': navigate('/howto'); return finish('opened', 'Opening how to use Riri.');
    case 'trip': navigate('/trip'); return finish('opened', 'Opening your clinic trip.');
    case 'open': return openTool(cmd.tool, cmd.query, cmd.practice);
  }
}

export function runCommand(text: string): string { return execute(parseCommand(text)); }

/** Shared dispatcher for the Ask sheet and voice control. Global safety,
 * unavailable external adapters and pending choices precede local actions. */
export function handleUtterance(text: string, scope: 'screen' | 'ask' = 'screen'): string {
  const t = commandText(text);
  if (!t) return '';
  const cmd = parseCommand(text);
  if (cmd.kind === 'stop' || cmd.kind === 'repeat' || cmd.kind === 'pause') return execute(cmd);
  if (/^(help|what can i say|commands|मदद चाहिए|क्या बोलूं)$/.test(t)) {
    const screen = top();
    const local = screen.actions.map(a => a.say[0]).slice(0, 8).join(', ');
    const msg = [screen.title, local, GLOBAL_HELP].filter(Boolean).join('. ');
    announce(msg);
    return msg;
  }
  if (/^(go back|back|पीछे|वापस)$/.test(t)) { cancelTask(); history.back(); return 'Back.'; }
  const obscured = typeof document !== 'undefined' && !!document.querySelector('dialog[open]');
  if (scope === 'screen' && (!obscured || top().title === 'Help') && getTask().status !== 'choosing' &&
      ((cmd.kind === 'unknown' && !cmd.unsupported) || (cmd.kind === 'open' && !cmd.practice))) {
    for (let i = stack.length - 1; i >= 0; i--) {
      const hit = matchAction(t, stack[i].actions);
      if (!hit || (hit.rest && !/^(?:find |where |press |remember |save |note |याद |कहाँ |braille for |write |type |sign |show |translate |say |speak |बोलो |route to |take me to |go to |navigate to |from |start from |amount )/.test(t))) {
        if (stack[i].title === 'Help') break;
        continue;
      }
      hit.action.run(hit.rest);
      return '';
    }
  }
  const reply = execute(cmd);
  if (/^(?:Sorry|Choose|Say|Skipped)/.test(reply)) announce(reply);
  return reply;
}

/** Registers a screen's voice commands while it is open, and announces the screen if voice control is on. */
export function useVoiceActions(title: string, actions: VoiceAction[]) {
  const ref = useRef(actions);
  ref.current = actions;
  useEffect(() => {
    const layer: Layer = { title, get actions() { return ref.current; } };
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
let paused = false;

export function startVoiceControl() {
  if (state.on) return;
  set({ on: true, error: '' });
  setBackgroundListener({
    cancel: stopVoiceControl,
    pause: () => { if (state.on && rec) { paused = true; rec.stop(); rec = null; } },
    resume: () => { if (state.on && paused) { paused = false; begin(); } }
  });
  begin();
}

function begin() {
  rec = listen({
    background: true,
    continuous: true,
    onText: (text, final) => {
      if (isSpeaking() || !state.on || paused) return; // never react to our own speech
      set({ heard: text });
      if (final && handleUtterance(text) === 'Stopped everything.') navigate('/stopped');
    },
    onError: (m) => { set({ error: m, on: false }); rec = null; },
    onEnd: () => { if (state.on && !paused) set({ on: false }); }
  });
}

export function stopVoiceControl() { paused = false; setBackgroundListener(null); rec?.stop(); rec = null; set({ on: false, heard: '' }); }

onStopAll(stopVoiceControl);
