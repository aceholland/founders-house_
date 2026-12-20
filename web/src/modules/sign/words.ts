import { labelKey } from './signs';

// Exact concept aliases from Guide's ReferenceSignLibrary. A word match gives
// a vocabulary example, not an interpretation of the surrounding sentence.
export const HINDI_ALIASES = new Map<string, string[]>([
  ['hello',['नमस्ते']], ['good morning',['सुप्रभात']], ['thank you',['धन्यवाद']], ['good night',['शुभ रात्रि']],
  ['dog',['कुत्ता']], ['cat',['बिल्ली']], ['bird',['पक्षी','चिड़िया']], ['fish',['मछली']],
  ['mother',['माँ','मां']], ['father',['पिता']], ['friend',['दोस्त','मित्र']], ['teacher',['शिक्षक']],
  ['school',['स्कूल','विद्यालय']], ['hospital',['अस्पताल']], ['doctor',['डॉक्टर']], ['medicine',['दवा']],
  ['patient',['मरीज','मरीज़']], ['sick',['बीमार']], ['healthy',['स्वस्थ']], ['weak',['कमजोर','कमज़ोर']],
  ['cold',['ठंडा']], ['hot',['गर्म']], ['bathroom',['बाथरूम']], ['family',['परिवार']], ['exercise',['व्यायाम']]
]);

export const MAX_STORY_TEXT = 8000;
export interface StoryUnit {
  start: number; end: number; captionStart: number; captionEnd: number;
  text: string; key: string;
}

/** Preserve punctuation and UTF-16 offsets for highlighting source text.
 * Only adjacent whitespace-separated tokens may form a multiword sign. */
export function storyUnits(text: string, labels: Iterable<string>): StoryUnit[] {
  if (!text || text.length > MAX_STORY_TEXT) return [];
  const keys = new Set<string>();
  let longest = 1;
  for (const label of labels) {
    const key = labelKey(label);
    keys.add(key);
    longest = Math.max(longest, Math.min(key.split(' ').length, 16));
  }
  const words = Array.from(text.matchAll(/[\p{L}\p{M}\p{N}]+(?:['’\-][\p{L}\p{M}\p{N}]+)*/gu),
    m => ({start:m.index!, end:m.index! + m[0].length}));
  const units: StoryUnit[] = [];
  for (let i = 0; i < words.length;) {
    const start = words[i].start;
    let last = i;
    for (let j = i + 1; j < Math.min(words.length, i + longest); j++) {
      if (!/^[^\S\n\r]+$/.test(text.slice(words[j-1].end, words[j].start))) break;
      if (keys.has(labelKey(text.slice(start, words[j].end)))) last = j;
    }
    const end = words[last].end;
    const value = text.slice(start, end);
    units.push({ start, end, text:value, key:labelKey(value), captionStart:0, captionEnd:0 });
    i = last + 1;
  }
  let first = 0;
  for (let i = 0; i < units.length; i++) {
    const end = units[i + 1]?.start ?? text.length;
    if (i === units.length - 1 || /[.!?।\n\r]/.test(text.slice(units[i].end, end)) || end - units[first].start > 110) {
      for (let j = first; j <= i; j++) {
        units[j].captionStart = first ? units[first].start : 0;
        units[j].captionEnd = end;
      }
      first = i + 1;
    }
  }
  return units;
}

export function adjacentCaption(units: StoryUnit[], index: number, step: -1|1): number | undefined {
  const current = units[index];
  if (!current) return;
  let i = index;
  while (units[i]?.captionStart === current.captionStart) i += step;
  if (!units[i]) return;
  while (i > 0 && units[i-1].captionStart === units[i].captionStart) i--;
  return i;
}

export function indexedLabels<T extends {label:string}>(items:T[], includeHindi = true) {
  const result = new Map<string,T>();
  for (const item of items) {
    const key = labelKey(item.label);
    if (!result.has(key)) result.set(key, item);
  }
  if (includeHindi) for (const [label, aliases] of HINDI_ALIASES) {
    const entry = result.get(label);
    if (entry) for (const alias of aliases) if (!result.has(labelKey(alias))) result.set(labelKey(alias), entry);
  }
  return result;
}

export function matchingTerms<T>(text: string, entries: Map<string,T>): T[] {
  const matches: T[] = [];
  for (const unit of storyUnits(text, entries.keys())) {
    const item = entries.get(unit.key);
    if (item !== undefined) matches.push(item);
  }
  return matches;
}
