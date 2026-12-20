import { recommended, TOOLS } from '../core/tools';
import type { Profile } from '../core/profile';

export const shortcuts = [
  { id:'trip', title:'Plan my trip', icon:'route', blurb:'Clinic visit' },
  { id:'pay', title:'Scan & pay', icon:'qr', blurb:'Choose UPI or practice' },
  ...TOOLS
];

export function homeCards(p: Pick<Profile, 'needs'|'shortcuts'>) {
  const custom = p.shortcuts.map(id => shortcuts.find(t => t.id === id));
  if (custom.length === 3 && new Set(p.shortcuts).size === 3 && custom.every(Boolean)) return custom.map(t => t!);
  return p.needs.length ? recommended(p.needs) : [shortcuts[0], TOOLS.find(t => t.id === 'sound')!, TOOLS.find(t=>t.id==='talk')!];
}
