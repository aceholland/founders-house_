import type { OsmNode } from './graph';

export const noteLimit = 240;
export type EntranceNote = { note: string; checked: number };

// Include position as imported maps can reuse node ids. Different names can
// also snap to the same path node, so keep those place cards separate.
export function entranceKey(place: OsmNode, name: string) {
  return 'riri.entrance.v1.' + JSON.stringify([place.id, place.lat, place.lon, name]);
}

export function expired(note: EntranceNote, now = Date.now()) {
  return note.checked > now || now - note.checked >= 30 * 86400000;
}

export function checkedNote(text: string, checked = Date.now()): EntranceNote | null {
  const note = text.trim();
  if (!note || note.length > noteLimit || !Number.isSafeInteger(checked) || checked <= 0 || checked > 8.64e15) return null;
  return { note, checked };
}

export function readNote(key: string): EntranceNote | null {
  try {
    const item = JSON.parse(localStorage.getItem(key) || 'null');
    return typeof item?.note === 'string' && typeof item.checked === 'number' ? checkedNote(item.note, item.checked) : null;
  } catch { return null; }
}

// A sign may say "NO ramp" or "lift closed". Keep the original wording,
// never infer availability or measurements from isolated nouns.
const accessWords = /\b(?:ramps?|lifts?|elevators?|steps?|stairs?|staircases?|wheelchairs?|accessible|accessibility)\b|रैंप|रैम्प|लिफ्ट|सीढ़|सीढ|व्हीलचेयर|सुलभ/iu;

export function signClues(text: string): string[] {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const clues = new Set<string>();
  for (let i = 0; i < lines.length; i++) {
    if (!accessWords.test(lines[i]) || lines[i].length > 120) continue;
    const before = lines[i-1] || '';
    const after = lines[i+1] || '';
    const prefix = /^(?:no|no access)$/i.test(before) || (!accessWords.test(lines[i-2] || '') && /^(?:closed|out of order)$/i.test(before)) ? before + ' ' : '';
    const suffix = /^(?:closed|not working|out of order|unavailable|blocked|बंद)$/i.test(after) ? ' ' + after : '';
    clues.add(prefix + lines[i] + suffix);
    if (clues.size === 4) break;
  }
  return [...clues];
}
