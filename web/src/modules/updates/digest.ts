export const categories = ['Messages', 'Calendar', 'Routes'] as const;
export type Category = typeof categories[number];
export interface Source { id: string; name: string; category: Category; allowed: boolean }
export interface Entry { id: string; source: string; at: number }
export interface Snapshot { items: Entry[]; at: number; revision: number }

export function digest(apps: Source[], snapshot: Snapshot, now = Date.now()) {
  const approved = new Map(apps.filter(a => a.allowed).map(a => [a.id, a]));
  const items = snapshot.items.filter(item => approved.has(item.source) && item.at <= snapshot.at &&
    now >= item.at && now - item.at < 86_400_000);
  const lines = categories.map(category => {
    const sources = [...approved.values()].filter(a => a.category === category);
    if (!sources.length) return category + ' unavailable.';
    return sources.map(app => {
      const n = items.filter(item => item.source === app.id).length;
      return app.name + ' · ' + n + ' active ' + (n === 1 ? 'alert' : 'alerts') + '.';
    }).join(' ');
  });
  return { items, summary: lines.join(' ') };
}

export function fixture(now: number) {
  const apps: Source[] = [
    { id:'one', name:'Sample messages', category:'Messages', allowed:true },
    { id:'two', name:'Sample calendar', category:'Calendar', allowed:true },
    { id:'three', name:'Excluded app', category:'Routes', allowed:false }
  ];
  const sample: Snapshot = { at: now, revision: 0, items: [
    { id:'a', source:'one', at:now-30000 },
    { id:'b', source:'one', at:now-90000 },
    { id:'c', source:'two', at:now-120000 },
    { id:'d', source:'three', at:now-60000 },
    { id:'e', source:'two', at:now-90000000 }
  ] };
  return digest(apps,sample,now).summary;
}

export const time = (value:number) => [Math.floor(value/60), value%60].map(v=>String(v).padStart(2,'0')).join(':');
export const minutes = (value:string) => /^\d\d:\d\d$/.test(value) ? 60*Number(value.slice(0,2))+Number(value.slice(3)) : -1;
export function quiet(at:number, start:number, end:number) {
  return start < end ? at >= start && at < end : start > end && (at >= start || at < end);
}
