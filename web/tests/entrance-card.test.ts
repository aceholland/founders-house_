import { describe, expect, it } from 'vitest';
import { checkedNote, entranceKey, expired, readNote, signClues } from '../src/modules/routes/entranceCard';

describe('Entrance check', () => {
  it('keeps closure and negation words and discards unrelated lines', () => {
    expect(signClues('Private number\nNo\nRAMP\nLIFT\nOUT OF ORDER\nSTEPS ONLY\nलिफ्ट बंद'))
      .toEqual(['No RAMP', 'LIFT OUT OF ORDER', 'STEPS ONLY', 'लिफ्ट बंद']);
    expect(signClues('stepping out\nforklifts\nRampage\nDoor 90cm')).toEqual([]);
    expect(signClues('LIFT\nLIFT\nRAMP\nSTEPS\nLIFT B\nLIFT C')).toHaveLength(4);
  });
  it('keeps named points and reused map ids separate', () => {
    const node = { id:'1', lat:12, lon:77, tags:{} };
    const key = entranceKey(node,'Office');
    expect(entranceKey(node,'School')).not.toBe(key);
    expect(entranceKey({...node, lat:15},'Office')).not.toBe(key);
  });
  it('rejects blank and broken notes, expires after 30 days and handles clock rollback', () => {
    expect(checkedNote('   ')).toBeNull();
    expect(checkedNote('x'.repeat(241))).toBeNull();
    expect(checkedNote('ok',NaN)).toBeNull();
    expect(readNote('missing')).toBeNull();
    const note = checkedNote('  Lift out  ',100)!;
    expect(note).toEqual({ note:'Lift out', checked:100 });
    expect(expired(note,99)).toBe(true);
    expect(expired(note,99 + 30*86400000)).toBe(false);
    expect(expired(note,100 + 30*86400000)).toBe(true);
  });
});
