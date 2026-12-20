import { Capacitor, registerPlugin } from '@capacitor/core';
import { allPeople, DIMENSIONS, MAX_PEOPLE, unit } from './faces';

export interface ProtectedPerson { id: string; name: string; enrolledAt: number }
interface Candidate { name: string; score: number }
interface Vault {
  list(): Promise<{ people: ProtectedPerson[] }>;
  enroll(args: { name: string; template: number[]; consent: boolean }): Promise<{ id: string }>;
  compare(args: { sample: number[]; consent: boolean }): Promise<{ candidates: Candidate[] }>;
  remove(args: { id: string }): Promise<void>;
  revoke(): Promise<void>;
}
const vault = registerPlugin<Vault>('FaceVault');
export const hasFaceVault = () => Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable('FaceVault');
export const protectedPeople = async () => (await vault.list()).people;
export const forgetProtected = (id: string) => vault.remove({ id });
export const revokeProtected = () => vault.revoke();

export async function enrollProtected(name: string, vector: number[], agreed: boolean) {
  const label = name.trim();
  if (!agreed || !hasFaceVault() || !label || label.length > 40 || /[\p{N}\p{C}@]/u.test(label) ||
      vector.length !== DIMENSIONS || !unit(vector)) throw new Error('Cannot save this template.');
  return vault.enroll({ name: label, template: vector, consent: agreed });
}

// Scores across both stores must agree on one clear best candidate. Do not
// expose a second-place name to the UI or bring stored templates into JS.
export function likelyName(candidates: Candidate[]) {
  const [first, second] = candidates.filter(c => Number.isFinite(c.score)).sort((a,b) => b.score - a.score);
  if (!first || first.score < 0.60 || (second && first.score - second.score < 0.12)) return null;
  return first.name;
}

export async function compareOnce(vector: number[], agreed: boolean, includeProtected: boolean) {
  if (!agreed) return 'Ask the person for permission to compare first.';
  const sample = unit(vector);
  if (!sample) return 'A comparison could not be made.';
  try {
    const candidates: Candidate[] = allPeople().map(p => ({
      name: p.name,
      score: p.vector.reduce((sum, x, i) => sum + x * sample[i], 0)
    }));
    if (includeProtected && hasFaceVault()) {
      const out = await vault.compare({ sample, consent: agreed });
      candidates.push(...out.candidates.slice(0, MAX_PEOPLE));
    }
    if (!candidates.length) return 'There are no enrolled people available. Open Faces to add someone with their permission.';
    const suggestion = likelyName(candidates);
    return suggestion ? 'This may be ' + suggestion + '. Ask them to confirm.' : 'I could not make a confident match.';
  } finally { sample.fill(0); }
}
