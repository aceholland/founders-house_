import {describe,expect,it} from 'vitest';
import {parseCommand} from '../src/core/router';

describe('Screen descriptions are explicit',()=>{
  it.each(['describe my screen','share my screen','describe reels','describe videos','audio description','रील समझाओ','स्क्रीन बताओ'])('opens the description tool without granting consent for %s',phrase=>{
    expect(parseCommand(phrase)).toEqual({kind:'narrate'});
  });
  it('does not accept a sentence with a quoted screen command',()=>{
    expect(parseCommand('he said describe my screen tomorrow').kind).not.toBe('narrate');
  });
});
