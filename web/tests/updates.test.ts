import { describe, expect, it } from 'vitest';
import { digest, fixture, minutes, quiet, time, type Snapshot, type Source } from '../src/modules/updates/digest';

describe('opt-in updates', () => {
  const now = 90_000_000;
  const apps: Source[] = [
    { id:'a', name:'Inbox', category:'Messages', allowed:true },
    { id:'b', name:'Private', category:'Calendar', allowed:false }
  ];
  const data: Snapshot = { at:now, revision:1, items:[
    { id:'good', source:'a', at:now-500 },
    { id:'old', source:'a', at:now-86_400_000 },
    { id:'late', source:'a', at:now+10 },
    { id:'excluded', source:'b', at:now-1 },
    { id:'unknown', source:'c', at:now-1 }
  ] };
  it('retains only active scoped references and identifies missing sources', () => {
    const result=digest(apps,data,now);
    expect(result.items.map(i=>i.id)).toEqual(['good']);
    expect(result.summary).toBe('Inbox · 1 active alert. Calendar unavailable. Routes unavailable.');
  });
  it('does not present removed or revoked items as current', () => {
    expect(digest([],data,now).items).toEqual([]);
    expect(digest(apps,{...data, items:[]},now).summary).toContain('0 active alerts');
  });
  it('uses standalone sample data for the offline check', () => {
    expect(fixture(now)).toContain('Sample messages · 2 active alerts.');
    expect(fixture(now)).toContain('Sample calendar · 1 active alert.');
    expect(fixture(now)).not.toContain('Excluded app');
  });
  it('preserves local time and crosses midnight', () => {
    expect(minutes(time(30))).toBe(30);
    expect(quiet(minutes('23:40'),1320,420)).toBe(true);
    expect(quiet(minutes('06:59'),1320,420)).toBe(true);
    expect(quiet(minutes('07:00'),1320,420)).toBe(false);
    expect(quiet(630,540,720)).toBe(true);
  });
});
