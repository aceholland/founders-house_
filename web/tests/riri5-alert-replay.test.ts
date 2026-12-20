import { describe, expect, it, vi } from 'vitest';
import { feedback } from '../src/core/feedback';
import { replayAlerts } from '../src/modules/check/alertReplay';

describe('Device check silent hazard replay',()=>{
  it('counts warning and STOP transitions, including an approach outside close range',()=>{
    const cases=replayAlerts();
    expect(cases.map(c=>[c.warnings,c.stops])).toEqual([[0,0],[1,0],[0,0],[0,1],[0,1],[0,0],[0,1],[0,2],[0,1]]);
    expect(cases[3].firstStopMs).toBeLessThanOrEqual(3000);
    expect(cases[4].firstStopMs).toBe(0);
    expect(cases.every(c=>c.pass)).toBe(true);
  });

  it('is repeatable without touching shared app feedback',()=>{
    const notify=vi.spyOn(feedback,'replace');
    const before=feedback.current;
    try {
      expect(replayAlerts()).toEqual(replayAlerts());
      expect(notify).not.toHaveBeenCalled();
      expect(feedback.current).toBe(before);
    } finally { notify.mockRestore(); }
  });
});
