import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseSubtitles } from '../src/modules/media/MediaScreen';
import { containsName } from '../src/modules/media/ClassScreen';
import { addPerson, allPeople, clearPeople, removePerson } from '../src/modules/social/faces';

describe('Riri private lessons and captions', () => {
  it('reads WebVTT, including cue settings and two-line cues', () => {
    expect(parseSubtitles('WEBVTT\r\n\r\n00:02.200 --> 00:05.500 align:start\r\nA\r\n<b>B</b>')).toEqual([
      { start: 2.2, end: 5.5, text: 'A B' }
    ]);
  });
  it('keeps ordered SRT content and ignores broken or empty cue blocks', () => {
    expect(parseSubtitles('1\n00:00:04,100 --> 00:00:05,050\nLater\n\n2\n00:00:01,000 --> 00:00:02,000\nFirst\n\n3\n00:00:07 -->\n\n4\n00:04 --> 00:01\nBackwards'))
      .toEqual([{ start: 1, end: 2, text: 'First' }, { start: 4.1, end: 5.05, text: 'Later' }]);
  });
  it('respects full names, Hindi vowel marks and word boundaries', () => {
    expect(containsName('Asha, please come in', 'Asha Rao')).toBe(false);
    expect(containsName('Asha Rao! Room 1.', 'asha rao')).toBe(true);
    expect(containsName('Sasha, please come in', 'Asha')).toBe(false);
    expect(containsName('रीना, यहाँ आएँ।', 'रीना')).toBe(true);
    expect(containsName('रानी, यहाँ आएँ।', 'रीना')).toBe(false);
  });
});

describe('G05 temporary templates', () => {
  afterEach(() => { clearPeople(); vi.unstubAllGlobals(); });
  it('does not read or write Guide templates, and clears vectors on revocation', () => {
    const setItem = vi.fn();
    vi.stubGlobal('localStorage', { setItem });
    const sample = Array(256).fill(1);
    expect(addPerson('Alex', sample)).toBe(true);
    expect(addPerson('alex', sample)).toBe(false);
    expect(addPerson('Sam', [NaN])).toBe(false);
    const saved = allPeople()[0];
    removePerson(saved.id);
    expect(saved.vector.every(v => v === 0)).toBe(true);
    expect(allPeople()).toHaveLength(0);
    expect(setItem).not.toHaveBeenCalled();
  });
});
