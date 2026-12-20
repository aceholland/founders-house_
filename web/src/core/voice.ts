import { useEffect, useRef, useSyncExternalStore } from 'react';
import { announce, feedback, onStopAll, pauseAll, Priority, repeatLast, stopAll } from './feedback';
import { navigate } from './nav';
import { requestCamera, type CameraAction } from './cameraRequest';
import { getProfile, updateProfile } from './profile';
import { commandText, detailPhrases, localControl, norm, parseCommand, parseDetail, type Command, type DetailKey } from './router';
import { cancelTask, dispatchTask, getTask, startTask, taskToken, type TaskResult } from './task';
import { canListen, isSpeaking, listen, Listener, setBackgroundListener, setSpokenStopHandler, speak } from './speech';
import { toolById } from './tools';
import { specialRequest } from './assistant';
import { askGemma,journeyCommand,planGoal } from '../modules/companion/session';
export { norm } from './router';

/*
 * Each screen registers its own actions. Resolve global safety commands first.
 * An open Ask dialog must not trigger actions on an obscured screen.
 */

export interface VoiceAction {
  say: string[];
  run: (rest: string) => void;
  /** Opt in for commands like “where did I leave my keys” on a particular screen. */
  acceptsRest?: boolean;
}

interface Layer { title: string; path: string; actions: VoiceAction[] }
const activePath = () => typeof location === 'undefined' ? '' : location.hash.replace(/^#/, '').split('?')[0] || '/';
export function detailVoiceActions(save: (key: DetailKey, value: string) => void, say: (message: string) => void): VoiceAction[] {
  return (Object.keys(detailPhrases) as DetailKey[]).map(key => ({
    say: detailPhrases[key], acceptsRest: true,
    run: rest => {
      const value = parseDetail(key, rest);
      if (!value) {
        say(key === 'contactPhone' ? 'Say contact number, then the full phone number.' : 'Please say the name again.');
        return;
      }
      save(key, value);
      if (key === 'contactPhone') say('Contact number ending in ' + value.slice(-3).split('').join(' ') + '.');
      else say((key === 'wakeName' ? 'Your name is ' : 'Contact name is ') + value + '.');
    }
  }));
}

const stack: Layer[] = [];
const top = (): Layer => stack[stack.length - 1] ?? { title: '', path: '', actions: [] };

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
const GLOBAL_HELP = 'Say start seeing, open Walk, describe, read, sound alerts, talk, routes, braille, plan my trip, scan and pay, all tools, settings, go back, go home, repeat, help me, or stop all.';

function finish(kind: TaskResult['kind'], summary: string) {
  dispatchTask({ ...taskToken(), type: 'finish', result: { kind, summary } });
  return summary;
}

function openTool(id: string, query?: string, practice = false) {
  const tool = toolById(id);
  if (!tool) return finish('unavailable', NO_CHOICE);
  // Ordinary tool navigation carries no permission to start a sensor.
  const path = practice ? '/pay' : '/' + tool.id + (query ? '?q=' + encodeURIComponent(query) : '');
  navigate(path);
  return finish('opened', practice ? 'Opening practice checkout.' : 'Opening ' + tool.title + '.');
}

function execute(cmd: Command): string {
  switch (cmd.kind) {
    case 'stop': stopAll(); return 'Stopped everything.';
    case 'decline': return 'No action taken.';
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
    case 'preference': {
      if (cmd.key === 'voiceControl') {
        if (cmd.enabled && !canListen()) return 'Sorry, voice control is unavailable on this device.';
        requestVoiceControl(cmd.enabled);
      } else updateProfile({ [cmd.key]: cmd.enabled });
      const reply = cmd.label[0].toUpperCase() + cmd.label.slice(1) + (cmd.enabled ? ' on.' : ' off.');
      announce(reply);
      return reply;
    }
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
    case 'setup': navigate('/setup'); return finish('opened', 'Opening setup.');
    case 'tools': navigate('/tools'); return finish('opened', 'Opening all tools.');
    case 'see': navigate('/see'); return finish('opened', 'Opening live vision.');
    case 'checkout': navigate('/checkout'); return finish('opened', 'Opening scan and pay.');
    case 'narrate': navigate('/narrate'); return finish('opened', 'Opening screen description.');
    case 'settings': navigate('/settings'); return finish('opened', 'Opening settings.');
    case 'howto': navigate('/howto'); return finish('opened', 'Opening how to use Riri.');
    case 'trip': navigate('/trip'); return finish('opened', 'Opening your clinic trip.');
    case 'open': return openTool(cmd.tool, cmd.query, cmd.practice);
  }
}

export function runCommand(text: string): string { return execute(parseCommand(text)); }

// Only the visible review screen may handle an amount. Normalizing generic
// commands strips punctuation, which would corrupt the decimal separator.
export function reviewAmount(raw: string): string | null {
  const input = raw.toLowerCase().trim().match(/(?:^|[\s,])(?:amount|राशि|रकम)\s+(.+)$/u)?.[1]
    .replace(/[.!?।]$/, '').replace(/ please$/, '').replace(/^₹\s*/,'')
    .replace(/\s*(?:rupees?|रुपये|रुपए)$/u,'').replace(/[०-९]/g,d=>String(d.charCodeAt(0)-0x0966)).trim() ?? '';
  if (!/\d/.test(input)) return /^[a-z\p{Script=Devanagari} -]+$/u.test(input) ? input : null;
  return /^\d+(?:\.\d{1,2})?$/.test(input) ? input : null;
}

function scopedCommand(raw: string, t: string, cmd: Command): string | undefined {
  const path = activePath();
  const amount = /^(?:amount|राशि|रकम)(?: |$)/u.test(t) && t!=='राशि बदलें';
  const see = (path === '/see'||path==='/sample-review') && (amount || /^(?:review payment|open payment app|cancel payment|cancel review|dismiss payment|read payment|repeat payment|change amount|edit amount|राशि बदलें|भुगतान रद्द करें|भुगतान देखें|quiet walking|quiet descriptions|stop saving scenes|stop camera|cancel scan)$/u.test(t) || cmd.kind==='checkout');
  const checkout = path==='/checkout' && /^(?:scan upi qr|upi payment|real payment|practice checkout|practice payment|start practice|scan upi|यूपीआई स्कैन करें|अभ्यास करें)$/u.test(t);
  const narrate = path === '/narrate' && /^(?:open (?:instagram|youtube|vlc)|share my screen|stop sharing|start sharing|describe (?:instagram|youtube|vlc)|इंस्टाग्राम खोलो|यूट्यूब खोलो|शेयर बंद करो)$/.test(t);
  if (!see && !narrate && !checkout) return;
  for (const layer of [...stack].reverse()) {
    if (layer.path !== path) continue;
    const match = matchAction(see && cmd.kind==='checkout' ? 'scan and pay' : t, layer.actions);
    if (!match || (match.rest && !(amount && match.action.acceptsRest))) continue;
    const rest = amount ? reviewAmount(raw) : '';
    if (rest === null) break;
    match.action.run(rest);
    return '';
  }
  const reply = amount ? 'Say one amount in rupees during a payment review.' : 'That command is unavailable here.';
  announce(reply);
  return reply;
}

// Only an explicit request can start a camera. Opening a tool or resolving an
// ambiguous choice stays passive. Keep a running session on its current screen.
function cameraCommand(t:string, path:string): string | undefined {
  if(path==='/routes'&&t==='guide me')return;
  let target:'/guide'|'/see'='/see';
  let action:CameraAction;
  if (/^start (?:walk|walking|guide)$/.test(t) && path!=='/routes') {
    target=path==='/see'?'/see':'/guide';
    action='start';
  } else if (/^(?:guide me|start seeing|start see|start live vision|गाइड शुरू करो)$/.test(t) ||
      (t==='start camera' && ['/','/guide','/see','/tools'].includes(path))) {
    target=path==='/guide'?'/guide':'/see';
    action='start';
  } else if (path==='/'||path==='/see'||path==='/tools') {
    if (/^(?:read|read text|read this|read this text|read aloud|read page|read the page|पढ़ो|यह पढ़ो|पाठ पढ़ो)$/.test(t)) action='read';
    else if (/^(?:describe|describe this|describe the scene|describe my surroundings|what do you see|what(?:'s| is) around(?: me)?|आसपास क्या है|बताओ)$/.test(t)) action='describe';
    else if (path==='/see' && /^(?:what(?:'s| is) (?:ahead|in front)(?: of me)?|आगे क्या है)$/.test(t)) action='describe';
      else if (/^(?:read handwriting|read my notes|लिखावट पढ़ो)$/.test(t)) action='handwriting';
    else return;
  } else return;
  requestCamera(target,action);
  return target==='/guide'?'Opening Walk.':'Opening live vision.';
}

/** Shared dispatcher for the Ask sheet and voice control. Global safety,
 * unavailable external adapters and pending choices precede local actions. */
export function handleUtterance(text: string, scope: 'screen' | 'ask' = 'screen'): string {
  const t = commandText(text);
  if (!t) return '';
  const cmd = parseCommand(text);
  const obscured = typeof document !== 'undefined' && !!document.querySelector('dialog[open]');
  if (cmd.kind === 'stop' || cmd.kind === 'repeat' || cmd.kind === 'pause' || cmd.kind==='decline') return execute(cmd);
  if(feedback.current?.priority===Priority.DANGER&&cmd.kind!=='sos'&&!localControl.test(t))return 'Urgent warning active.';
  const path=activePath();
  if((scope==='ask'||!obscured)&&/^(?:open |start |show )?(?:walkthrough|feature walkthrough|riri walkthrough|guided tour|demo guide|डेमो)$/.test(t)){
    navigate('/tour');return 'Opening feature walkthrough.';
  }
  if((scope==='ask'||!obscured) && getTask().status!=='choosing'){
    const camera=cameraCommand(t,path);
    if(camera)return camera;
  }
  // The Ask sheet may request a scan or change narration, never submit
  // an amount or open the bank app behind the dialog.
  const askLocal=scope==='ask' && (path==='/checkout'||(path==='/see' &&
    (cmd.kind==='checkout'||localControl.test(t)||/^(?:alerts only|resume descriptions|automatic reading (?:on|off)|what is approaching|what is moving away|repeat answer|is (?:a|an|the) .+|find button .+|where (?:did i (?:leave|put)|is|are) .+)$/.test(t))) ||
    (path==='/class'&&t==='stop camera')||
    (path==='/guide' && /^(?:describe|what is ahead|what do you see|what is around me|stop camera)$/.test(t)));
  if ((scope === 'screen' && !obscured) || askLocal) {
    const reply = scopedCommand(text, t, cmd);
    if (reply !== undefined) return reply;
  }
  if (/^(help|what can i say|commands|मदद चाहिए|क्या बोलूं)$/.test(t)) {
    const screen = top();
    const layers = screen.title === 'Help' ? [screen] : stack;
    const local = layers.flatMap(layer => layer.actions.map(a => a.say[0])).slice(0, 12).join(', ');
    const msg = [screen.title, local, GLOBAL_HELP].filter(Boolean).join('. ');
    announce(msg);
    return msg;
  }
  if (/^(go back|back|पीछे|वापस)$/.test(t)) { cancelTask(); history.back(); return 'Back.'; }
  if((scope==='ask'||!obscured)&&getTask().status!=='choosing'&&!['/kiosk','/checkout','/pay','/narrate'].includes(activePath())){
    const action=journeyCommand(t);
    if(action)return action;
    if(/^(?:open )?gemma setup$/.test(t)){
      navigate('/companion?model=1');return 'Opening Gemma setup.';
    }
    if(/^(?:open (?:gemma|planner|task planner)|plan with riri|योजना बनाओ)$/.test(t)){
      navigate('/companion');return 'Opening task planner.';
    }
    const study=text.trim().match(/^(?:(?:hey )?riri[, ]+)?(?:please )?ask gemma[ ,:]+(.+)$/i);
    if(study)return askGemma(study[1]);
    const goal=t.match(/^(?:plan with riri|plan my task|make a plan for|योजना बनाओ) (.+)$/);
    if(goal)return planGoal(goal[1]);
    if(/^(?:vision tools|hearing tools|mobility tools|touch tools)$/.test(t)){
      navigate('/access?mode='+t.split(' ')[0]);return 'Opening '+t+'.';
    }
  }
  const localOnly=['/library','/updates','/notebook','/plans','/errands','/checkin','/reports','/companion','/access','/tour'].includes(activePath());
  if ((askLocal || (scope === 'screen' && (!obscured || top().title === 'Help'))) && getTask().status !== 'choosing' &&
      ((cmd.kind === 'unknown' && (!cmd.unsupported || localOnly)) || cmd.kind === 'open' || cmd.kind === 'trip' || (cmd.kind==='reference'&&activePath()==='/assistant') ||
        (cmd.kind === 'preference' && (cmd.key === 'captions' || cmd.key === 'voiceControl')))) {
    for (let i = stack.length - 1; i >= 0; i--) {
      if (stack[i].path !== activePath()) continue;
      const hit = matchAction(t, stack[i].actions);
      if (!hit || (hit.rest && !hit.action.acceptsRest && !/^(?:find |where |press |remember |save |note |याद |कहाँ |braille for |write |type |sign |show |translate |say |speak |बोलो |route to |take me to |go to |navigate to |from |start from |amount )/.test(t))) {
        if (stack[i].title === 'Help') break;
        continue;
      }
      hit.action.run(hit.rest);
      return '';
    }
  }
  if (localControl.test(t)) return 'That command is unavailable here.';
  if ((scope==='ask'||!obscured) && path!=='/checkout' && (scope==='ask'||!['/see','/pay','/kiosk','/narrate'].includes(activePath())) &&
      getTask().status!=='choosing' && (cmd.kind==='unknown'||cmd.kind==='open')) {
    const special=specialRequest(text,scope==='ask'&&cmd.kind==='unknown'&&!cmd.unsupported);
    if(special)return special;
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
    const layer: Layer = { title, path: activePath(), get actions() { return ref.current; } };
    stack.push(layer);
    if (title && state.on && getProfile().speech) {
      const hints = ref.current.slice(0, 3).map((a) => a.say[0]).join(', ');
      speak(`${title}.${hints ? ` Say ${hints}, or help.` : ''}`, { interrupt: true });
    }
    return () => { const i = stack.indexOf(layer); if (i >= 0) stack.splice(i, 1); };
  }, [title]);
}

/* -------------------- Continuous voice mode -------------------- */

interface VoiceState { on: boolean; heard: string; error: string; suspended: boolean }
let state: VoiceState = { on: false, heard: '', error: '', suspended: false };
const listeners = new Set<() => void>();
function set(p: Partial<VoiceState>) { state = { ...state, ...p }; listeners.forEach((l) => l()); }
export function useVoiceState(): VoiceState { return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => state); }

let rec: Listener | null = null;
let paused = false;

/** Stop must also work in foreground dictation, while ordinary voice commands are suspended. */
setSpokenStopHandler(() => {
  stopAll();
  if (typeof location !== 'undefined') navigate('/stopped');
});

export function requestVoiceControl(on: boolean) {
  // App owns the subscription. Retry directly only if its preference is unchanged.
  if (!on) stopVoiceControl();
  if (on && getProfile().voiceControl && !state.on) startVoiceControl();
  else updateProfile({ voiceControl: on });
}

export function startVoiceControl() {
  if (state.on) return;
  set({ on: true, error: '', suspended: false });
  setBackgroundListener({
    cancel: stopVoiceControl,
    pause: () => { if (state.on && rec) { paused = true; rec.stop(); rec = null; set({ suspended:true, heard:'' }); } },
    resume: () => { if (state.on && paused) { paused = false; set({ suspended:false }); begin(); } }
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
    onError: (m) => {
      set({ error: m, on: false }); rec = null;
      setBackgroundListener(null);
      if (getProfile().voiceControl) updateProfile({voiceControl:false});
      announce(m);
    },
    onEnd: () => { if (state.on && !paused) set({ on: false }); }
  });
}

export function stopVoiceControl() { paused = false; setBackgroundListener(null); rec?.stop(); rec = null; set({ on: false, heard: '', suspended:false }); }

onStopAll(stopVoiceControl);
