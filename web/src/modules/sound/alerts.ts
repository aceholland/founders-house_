import { FeedbackEvent, Priority } from '../../core/feedback';
import type { HapticName } from '../../core/haptics';

/*
 * Sound alerts (sections 3.2 and 9.3 H2), ported from the Android SoundAlerts. YAMNet scores
 * per ~1 s window are checked against per-sound thresholds; road sounds must beat wind (which
 * mimics sirens) by a margin and need two consecutive windows unless very confident (an
 * N-of-M vote), and an alert expires 2.2 s after it was last heard.
 */

export interface SoundType {
  id: string;
  message: string;
  labels: string[];
  threshold: number;
  haptic: HapticName;
  priority: Priority;
  road: boolean;
}

export const SOUND_TYPES: SoundType[] = [
  { id: 'siren', message: 'Siren nearby', labels: ['Siren', 'Civil defense siren', 'Police car (siren)', 'Ambulance (siren)', 'Fire engine, fire truck (siren)', 'Emergency vehicle'], threshold: 0.76, haptic: 'siren', priority: Priority.DANGER, road: true },
  { id: 'horn', message: 'Vehicle horn nearby', labels: ['Vehicle horn, car horn, honking', 'Air horn, truck horn', 'Train horn', 'Toot'], threshold: 0.75, haptic: 'horn', priority: Priority.DANGER, road: true },
  { id: 'shout', message: 'Possible shouting nearby', labels: ['Shout', 'Bellow', 'Yell', 'Screaming', 'Children shouting'], threshold: 0.78, haptic: 'shout', priority: Priority.WARNING, road: true },
  { id: 'alarm', message: 'Alarm sounding', labels: ['Alarm', 'Alarm clock', 'Smoke detector, smoke alarm', 'Fire alarm', 'Car alarm', 'Buzzer'], threshold: 0.52, haptic: 'alarm', priority: Priority.WARNING, road: false },
  { id: 'doorbell', message: 'Doorbell', labels: ['Doorbell', 'Ding-dong'], threshold: 0.45, haptic: 'doorbell', priority: Priority.INFO, road: false },
  { id: 'knock', message: 'Knock at the door', labels: ['Knock'], threshold: 0.4, haptic: 'knock', priority: Priority.INFO, road: false },
  { id: 'baby', message: 'Baby crying', labels: ['Baby cry, infant cry'], threshold: 0.55, haptic: 'alarm', priority: Priority.WARNING, road: false },
  { id: 'water', message: 'Running water', labels: ['Water tap, faucet', 'Sink (filling or washing)'], threshold: 0.6, haptic: 'doorbell', priority: Priority.INFO, road: false }
];

export type SoundMode = 'road' | 'home' | 'all';
export type SoundLevels = Partial<Record<string, number>>;

export function typesFor(mode: SoundMode) {
  return SOUND_TYPES.filter((t) => mode === 'all' || (mode === 'road' ? t.road || t.id === 'alarm' : !t.road || t.id === 'shout'));
}

interface State { consecutive: number; lastSeen: number; lastVote: number; score: number; active: boolean }

export class SoundAlerts {
  private states = new Map<string, State>();

  classify(scores: Record<string, number>, sensitivity: number, now: number, mode: SoundMode = 'all', levels:SoundLevels={}): FeedbackEvent[] {
    const wind = Math.max(scores['Wind'] ?? 0, scores['Wind noise (microphone)'] ?? 0, scores['Rustle'] ?? 0);
    const events: FeedbackEvent[] = [];
    // Road mode uses stricter thresholds because traffic and wind produce false alarms.
    const strict = mode === 'road' ? 0.04 : 0;
    const enabled=typesFor(mode);
    for(const id of this.states.keys()) if(!enabled.some(type=>type.id===id))this.states.delete(id);
    for (const type of enabled) {
      let st = this.states.get(type.id);
      if (!st) { st = { consecutive: 0, lastSeen: -Infinity, lastVote:-Infinity, score: 0, active: false }; this.states.set(type.id, st); }
      if(now-st.lastVote>1200 || now<st.lastVote)st.consecutive=0;
      const score = Math.max(0, ...type.labels.map((l) => scores[l] ?? 0));
      const adjustment = (0.5 - Math.min(1, Math.max(0, levels[type.id] ?? sensitivity))) * (type.road ? 0.12 : 0.3);
      const threshold = type.threshold + adjustment + (type.road ? strict : 0);
      const confounder = type.id === 'shout' ? Math.max(wind, scores['Hubbub, speech noise, speech babble'] ?? 0) : wind;
      const accepted = score >= threshold && (!type.road || score - confounder >= 0.22);
      if (accepted) {
        if(st.lastVote!==now)st.consecutive++;
        st.lastVote=now;
        if (!type.road || st.consecutive >= 2 || score >= 0.94) { st.active = true; st.score = score; st.lastSeen = now; }
      } else st.consecutive = 0;
      if (st.active && now - st.lastSeen > 2200) st.active = false;
      if (st.active) events.push({ key: type.id, priority: type.priority, message: type.message, risk: st.score, haptic: type.haptic });
    }
    return events;
  }

  reset() { this.states.clear(); }
}

/** Scores can swap order on every inference. Keep one cue in focus while it
 * remains present. An additional urgent sound still breaks through immediately.
 * Acknowledgement silences this episode only, never a different sound. */
export class SoundFocus {
  private winner='';
  private previous=new Set<string>();
  private muted=new Map<string,number>();

  choose(events:readonly FeedbackEvent[], now:number):FeedbackEvent[] {
    for(const [key,until] of this.muted) {
      if(now>=until || !events.some(event=>event.key===key))this.muted.delete(key);
    }
    const available=events.filter(e=>!this.muted.has(e.key));
    const priority=Math.max(...available.map(e=>e.priority));
    const same=available.filter(e=>e.priority===priority);
    const prior=same.find(e=>e.key===this.winner);
    const danger=same.find(e=>e.priority===Priority.DANGER&&!this.previous.has(e.key));
    const primary=danger??prior??same.sort((a,b)=>b.risk-a.risk)[0];
    this.previous=new Set(available.map(e=>e.key));
    this.winner=primary?.key??'';
    return primary?[primary]:[];
  }

  dismiss(key:string,now:number){
    if(this.winner===key)this.muted.set(key,now+5000);
  }
  reset(){this.muted.clear();this.previous.clear();this.winner='';}
}

/* ------- Custom-sound trainer: a sound is learned from three examples of YAMNet score vectors ------- */

export interface CustomSound { id: string; name: string; examples: number[][] }

export function cosine(a: number[], b: number[]) {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/** Matches the current score vector against learned sounds; needs high similarity to every example. */
export function matchCustom(vector: number[], sounds: CustomSound[], minSimilarity = 0.86): { sound: CustomSound; similarity: number } | null {
  let best: { sound: CustomSound; similarity: number } | null = null;
  for (const s of sounds) {
    const sims = s.examples.map((e) => cosine(vector, e)).sort((a, b) => b - a);
    const sim = (sims[0] + (sims[1] ?? sims[0])) / 2;
    if (sim >= minSimilarity && (!best || sim > best.similarity)) best = { sound: s, similarity: sim };
  }
  return best;
}

/** Background-like vectors (silence, speech) are poor examples for a custom sound. */
export function goodExample(scores: Record<string, number>): boolean {
  const silence = scores['Silence'] ?? 0;
  return silence < 0.5;
}
