import { describe, expect, it } from 'vitest';
import { defaultsForNeeds } from '../src/core/profile';
import { recommended } from '../src/core/tools';
import { parseCommand } from '../src/core/router';

describe('personalized interactions', () => {
  it('opens hearing tools without requiring speech', () => {
    expect(defaultsForNeeds(['hearing'])).toMatchObject({ voiceControl:false, captions:true, speech:false, vibration:true });
    expect(recommended(['hearing']).map(t => t.id)).toEqual(['sound','talk','class']);
  });
  it('combines touch and large text without automatic voice when both are selected', () => {
    expect(defaultsForNeeds(['vision','hearing'])).toMatchObject({ brailleVibration:true, largeText:true, speech:false, voiceControl:false });
    expect(recommended(['vision','hearing']).map(t => t.id)).toContain('braille');
  });
  it('enables speech and offers reading when vision is selected', () => {
    expect(defaultsForNeeds(['vision'])).toMatchObject({ speech:true, voiceControl:true });
    expect(recommended(['vision']).map(t => t.id)).toContain('read');
  });
  it('keeps the chosen mobility device and exposes control', () => {
    expect(defaultsForNeeds(['mobility'])).not.toHaveProperty('aid');
    expect(recommended(['mobility'])[0].id).toBe('control');
  });
  it('can route the spoken or typed title of every tool', () => {
    for (const id of ['guide','scene','read','memory','social','kiosk','sound','talk','media','class','control','routes','braille']) {
      const query: Record<string,string> = { scene:'describe', memory:'remember', social:'faces', class:'classroom', media:'signed media' };
      expect(parseCommand('open ' + (query[id] ?? id))).toMatchObject({ kind:'open', tool:id });
    }
  });
});
