import { useSyncExternalStore } from 'react';
import { android, liveActions } from '../../core/assistant';
import { announce, feedback, Priority } from '../../core/feedback';
import { ownResource, type ResourceOwner } from '../../core/resources';
import { haversine, type LatLon } from '../routes/geo';
import { showReminderCaption } from './ReminderCaption';

const minute = 60_000;
export const SNOOZES = 2;
export const RADIUS = 150;
const grace = 5 * minute;
interface Personal { due: number; snoozes: number; waiting: boolean }
interface Place { name: string; until: number; detail: string }
interface Battery { until: number; detail: string }
interface Snapshot {
  personal?: Personal;
  place?: Place;
  battery?: Battery;
  history: { message: string; at: number }[];
}
type Kind = 'personal'|'place'|'battery';
let state: Snapshot = { history: [] };
const listeners = new Set<() => void>();
export function getCheckIns() { return state; }
export function useCheckIns() {
  return useSyncExternalStore(fn => { listeners.add(fn); return () => listeners.delete(fn); }, getCheckIns);
}
function change(patch: Partial<Snapshot>, message?: string) {
  state = { ...state, ...patch };
  if (message) state.history = [{message, at: Date.now()}, ...state.history].slice(0,6);
  listeners.forEach(fn => fn());
}
export function clearHistory() { change({ history: [] }); }

// Foreground only. The global visibility/Stop handlers release cross-route
// owners as well. No coordinates, labels or timers are written to storage.
const active: Partial<Record<Kind, ResourceOwner>> = {};
const labels: Record<Kind, string> = {personal:'Check-in',place:'Place alert',battery:'Battery cue'};
function begin(kind: Kind) {
  if (active[kind]) return;
  const owner = ownResource(kind === 'place' ? 'location' : labels[kind].toLowerCase(), { crossRoute:true });
  if (!owner.active) return;
  active[kind] = owner;
  owner.cleanup(() => {
    if (active[kind] !== owner) return;
    delete active[kind];
    change({[kind]:undefined}, labels[kind]+' stopped.');
  });
  return owner;
}
export function end(kind: Kind) { active[kind]?.release(); }
function finish(kind: Kind, message: string) {
  const owner = active[kind];
  if (!owner) return;
  delete active[kind];
  owner.release();
  change({[kind]:undefined}, message);
}
function foreground(owner: ResourceOwner) {
  if (typeof document !== 'undefined' && document.hidden) owner.release();
  return owner.active;
}
function after(owner: ResourceOwner, ms: number, fn: () => void) {
  const id = setTimeout(() => { if (foreground(owner)) fn(); }, ms);
  owner.cleanup(() => clearTimeout(id));
  return () => clearTimeout(id);
}
// Avoid placing a stale reminder in the shared announcement queue. A hazard
// always wins. Stop, snooze or expiry cancels the pending cue, even mid-wait.
function cue(owner: ResourceOwner, message: string, haptic:'custom'|'doorbell'|'name', done?: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  function play() {
    if (!foreground(owner)) return;
    if (feedback.current && feedback.current.priority > Priority.INFO) {
      timer = setTimeout(play, 600);
      return;
    }
    announce(message, { haptic });
    showReminderCaption(message);
    done?.();
  }
  const cancel = () => clearTimeout(timer);
  owner.cleanup(cancel);
  play();
  return cancel;
}

let cancelRound: (() => void) | undefined;
function schedule(owner: ResourceOwner, due: number, snoozes: number) {
  cancelRound?.();
  let cancelCue: (()=>void) | undefined;
  const missed = () => finish('personal','Check-in expired without a reply. No message was sent.');
  const cancelDue = after(owner, due-Date.now(), () => {
    if (Date.now() >= due+grace) { missed(); return; }
    change({personal:{due,snoozes,waiting:true}},'Time to check in.');
    cancelCue = cue(owner,'Time to check in. Open Check-ins to reply or snooze.', 'name');
  });
  const cancelExpiry = after(owner, due+grace-Date.now(), missed);
  cancelRound = () => { cancelDue(); cancelExpiry(); cancelCue?.(); };
  change({personal:{due,snoozes,waiting:false}},snoozes?'Snoozed for five minutes.':'Personal check-in scheduled.');
}
function allowed(minutes:number) { return Number.isInteger(minutes) && minutes>=1 && minutes<=60; }
export function startCheckIn(minutes:number) {
  if (!allowed(minutes)) return;
  const owner = begin('personal');
  if (!owner) return;
  owner.cleanup(() => {cancelRound=undefined;});
  schedule(owner, Date.now()+minutes*minute, 0);
}
export function snooze() {
  const check = state.personal;
  const owner = active.personal;
  if (!owner || !check?.waiting || check.snoozes>=SNOOZES || !foreground(owner) || Date.now()>=check.due+grace) return;
  schedule(owner, Date.now()+grace, check.snoozes+1);
}
export function acknowledge() {
  if (state.personal?.waiting && Date.now()<state.personal.due+grace) finish('personal','Checked in. No message was sent.');
}

function valid(p: LatLon) {
  return Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat)<=90 && Math.abs(p.lon)<=180;
}
export function parsePlace(lat:string, lon:string) {
  if (![lat,lon].every(s => /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(s.trim()))) return;
  const target = {lat:Number(lat),lon:Number(lon)};
  return valid(target) ? target : undefined;
}

export function startPlace(name: string, minutes: number, target?: LatLon) {
  name = name.trim();
  if (!name || name.length>50 || !allowed(minutes) || (target && !valid(target))) return;
  const owner = begin('place');
  if (!owner) return;
  const until = Date.now()+minutes*minute;
  const expired = () => finish('place','Place alert expired. Location cleared.');
  after(owner, minutes*minute, expired);
  const progress = (detail:string) => {
    if (state.place?.detail !== detail) change({place:{name,until,detail}});
  };
  progress('Waiting for an accurate location.');
  let outside = false;
  let firstInside = 0;
  let lastFix = 0;
  let arrived = false;
  let stopWatch = () => {};
  const fail = (denied=false) => finish('place',denied ? 'Location permission denied. Place alert ended.' : 'Location unavailable. Place alert ended.');
  try {
    const geo = navigator.geolocation;
    const id = geo.watchPosition(p => {
      if (!foreground(owner) || arrived) return;
      if (Date.now()>=until) { expired(); return; }
      const pos = {lat:p.coords.latitude,lon:p.coords.longitude};
      const accuracy = p.coords.accuracy;
      if (!Number.isFinite(p.timestamp) || p.timestamp<=lastFix || Math.abs(Date.now()-p.timestamp)>15_000) return;
      lastFix = p.timestamp;
      if (!valid(pos) || !Number.isFinite(accuracy) || accuracy<0 || accuracy>50) {
        firstInside = 0;
        progress('Location is imprecise. Waiting for a better reading.');
        return;
      }
      target ??= pos;
      const distance = haversine(target,pos);
      if (distance-accuracy > RADIUS+25) outside = true;
      if (!outside || distance+accuracy>RADIUS) {
        firstInside = 0;
        progress(outside ? 'Waiting for arrival.' : 'Leave the area first. Riri will alert you on return.');
        return;
      }
      if (!firstInside || lastFix-firstInside>60_000) {
        firstInside = lastFix;
        progress('Near the place. Checking again.');
        return;
      }
      if (lastFix-firstInside<1000) return;
      arrived = true;
      stopWatch();
      progress('Arrival detected. Location stopped.');
      cue(owner,'You are near your marked place.','doorbell',() => finish('place','Near the marked place. Location cleared.'));
    }, e => { if (foreground(owner) && !arrived) fail(e.code===1); },
    {enableHighAccuracy:true,maximumAge:0,timeout:30_000});
    let watching = true;
    stopWatch = () => { if (watching) { watching=false; geo.clearWatch(id); } };
    owner.cleanup(stopWatch);
    if (arrived) stopWatch();
  } catch { if (owner.active) fail(); }
}

export function startBattery() {
  if (!liveActions()) return;
  const owner = begin('battery');
  if (!owner) return;
  const until = Date.now()+60*minute;
  const expired = () => finish('battery','Battery cue expired.');
  after(owner, 60*minute, expired);
  change({battery:{until,detail:'Checking battery.'}});
  async function poll(session: ResourceOwner) {
    if (!foreground(session)) return;
    const failed = () => finish('battery','Battery status unavailable. Cue stopped.');
    const timeout = after(session,10_000,failed);
    try {
      const {battery,charging} = await android.status();
      timeout();
      if (!foreground(session)) return;
      if (Date.now()>=until) { expired(); return; }
      if (!Number.isFinite(battery) || battery<0 || battery>100 || typeof charging!=='boolean') { failed(); return; }
      if (battery<=20 && !charging) {
        change({battery:{until,detail:'Low battery. Waiting for a quiet moment.'}});
        cue(session,'Low battery. '+battery+' percent left.','custom',() => finish('battery','Low battery at '+battery+'%. Cue finished.'));
        return;
      }
      change({battery:{until,detail:battery+'%'+(charging?' · charging':' remaining')}});
      after(session,minute,() => void poll(session));
    } catch { if (session.active) failed(); }
  }
  void poll(owner);
}
