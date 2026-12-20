/** Ephemeral labels only. No transcript, photo, raw sample, address or user identity. */
export type Channel = 'vision'|'sound'|'hearing'|'mobility';
export type Signal = { channel:Channel; text:string; urgent:boolean; at:number };
const ttl:Record<Channel,number> = { vision:4200, sound:6000, hearing:20000, mobility:15000 };
const signals = new Map<Channel,Signal>();
export function observe(channel:Channel, value:string, options:{urgent?:boolean}={}, at=performance.now()){
  const text=value.replace(/\s+/g,' ').trim().slice(0,160);
  if(!text || /@|https?:|upi:|\d{5,}|(?:\d[ .-]*){8,}/i.test(text)) { signals.delete(channel); return; }
  signals.set(channel, {channel,text,urgent:!!options.urgent,at});
}
export function recentSignals(now=performance.now()):Signal[]{
  for(const [key,event] of signals)if(event.at>now || now-event.at>=ttl[key])signals.delete(key);
  return Array.from(signals.values(),s=>({...s})).sort((a,b)=>Number(b.urgent)-Number(a.urgent)||b.at-a.at);
}
export function forgetSignals(){signals.clear();}
