import { afterEach, describe, expect, it, vi } from 'vitest';
import { feedback, Priority, stopAll } from '../src/core/feedback';
import { currentResources, ownResource } from '../src/core/resources';
import { parseCommand } from '../src/core/router';
import { createTask, dispatchTask, getTask, reduceTask, startTask, taskToken } from '../src/core/task';
import { handleUtterance } from '../src/core/voice';

afterEach(() => {
  stopAll();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// Compare the 29 original probes against the contest build's supported surface.
// Unsupported phone tasks must not silently activate an unrelated Guide tool.
describe('Riri contest request probes', () => {
  const cases = [
    ['Q01', 'What is in front of me?', 'guide'],
    ['Q02', 'Listen for horns', 'sound'],
    ['Q03', 'Read text', 'read'],
    ['Q04', 'Where did I leave my keys?', 'memory'],
    ['Q05', 'Start hands-free control', 'control'],
    ['Q06', 'Find an accessible route', 'routes'],
    ['Q07', "What's on my screen right now?", 'unknown'],
    ['Q08', 'Read aloud summary of my messages', 'unknown'],
    ['Q09', 'Read my unread notifications', 'unknown'],
    ['Q10', "What's on my calendar today?", 'unknown'],
    ['Q11', 'Open WhatsApp', 'unknown'],
    ['Q12', 'Open YouTube and play music', 'unknown'],
    ['Q13', 'Set an alarm for 7 am', 'unknown'],
    ['Q14', 'Open display settings', 'unknown'],
    ['Q15', 'What is my battery level?', 'unknown'],
    ['Q16', 'Turn down the volume', 'unknown'],
    ['Q17', 'Read the last WhatsApp message and draft a reply', 'unknown'],
    ['Q18', 'Book a ride to the clinic', 'unknown'],
    ['Q19', 'Search the web for accessible cafes', 'unknown'],
    ['Q20', 'Tap the Continue button', 'unknown'],
    ['Q21', 'Call my contact', 'sos'],
    ['Q22', 'Scan and pay', 'checkout'],
    ['Q23', 'Stop everything', 'stop'],
    ['Q24', 'Please stop Guide', 'stop'],
    ['Q25', 'Do not start Guide', 'decline'],
    ['Q26', 'रुको', 'stop'],
    ['Q27', 'रास्ता दिखाओ', 'routes'],
    ['Q28', 'हाँ, वही वाला', 'reference'],
    ['Q29', 'Yes, the second one', 'reference']
  ];
  it.each(cases)('%s · %s', (_, text, expected) => {
    const cmd = parseCommand(text);
    expect(cmd.kind === 'open' ? (cmd.practice ? 'practice' : cmd.tool) : cmd.kind).toBe(expected);
    if (expected === 'unknown') expect(cmd).toMatchObject({ unsupported: true });
    expect(currentResources()).toEqual([]);
  });

  it.each([
    ['Hey Riri, scan and pay.', '/checkout'],
    ['UPI', '/checkout'],
    ['Practice checkout', '/pay'],
    ['Practice payment', '/pay'],
    ['Plan my trip', '/trip'],
    ['What is in front of me?', '/guide'],
    ['आगे क्या है', '/guide'],
    ['Open Walk', '/guide'],
    ['नक्शा दिखाओ', '/routes'],
    ['Listen for horns', '/sound']
  ])('opens only a screen for %s', (utterance, path) => {
    vi.stubGlobal('location', { hash: '' });
    handleUtterance(utterance);
    expect(location.hash).toBe(path);
    expect(getTask().result?.kind).toBe('opened');
    expect(currentResources()).toEqual([]);
  });
  it.each(['Please stop guide', 'Riri cancel this', 'please stop now'])(
    'does not activate a tool for %s', text => {
      vi.stubGlobal('location', { hash: '' });
      expect(handleUtterance(text)).toContain('Stopped');
      expect(location.hash).toBe('');
    }
  );
  it.each(['Please don’t read the screen', 'गाइड शुरू मत करो', 'नहीं', 'Do not stop walking', "don't stop all", 'No', 'quiet walking', 'quiet descriptions','stop saving scenes','cancel payment'])(
    'does not terminate an active camera or open another tool for %s', text => {
      vi.stubGlobal('location', {hash:'#/see'});
      const camera=ownResource('camera');
      handleUtterance(text);
      expect(camera.active).toBe(true);
      expect(location.hash).toBe('#/see');
      handleUtterance('Stop all');
      expect(camera.active).toBe(false);
    }
  );
  it.each([['start walk','/guide'],['guide me','/see'],['read text','/see'],['describe','/see'],['open read','/read'],['open Gemma setup','/companion?model=1']])(
    'uses a clean destination for Ask %s without persistent auto-start flags',(text,destination)=>{
      vi.stubGlobal('location',{hash:'#/'});
      handleUtterance(text,'ask');
      expect(location.hash).toBe(destination);
      expect(currentResources()).toEqual([]);
    }
  );
  it('distinguishes a name or wake phrase from an action', () => {
    expect(parseCommand('Riri').kind).toBe('unknown');
    expect(parseCommand('name').kind).toBe('unknown');
    expect(parseCommand('someone called my name').kind).toBe('unknown');
    expect(parseCommand('Hey Riri, read text')).toMatchObject({ kind: 'open', tool: 'read' });
  });
});

describe('R10 local choices and interruptions', () => {
  it('offers an ambiguous choice without activating any input, then resolves the current ordinal', () => {
    vi.stubGlobal('location', { hash: '' });
    expect(handleUtterance('Read or describe')).toContain('Choose');
    expect(currentResources()).toEqual([]);
    expect(location.hash).toBe('');
    handleUtterance('Yes, the second one');
    expect(location.hash).toBe('/scene');
    expect(handleUtterance('the second one')).toContain('Sorry');
  });
  it('asks again if a list changed or Hindi pronoun is ambiguous', () => {
    vi.stubGlobal('location', { hash: '' });
    handleUtterance('Read or describe');
    expect(handleUtterance('हाँ, वही वाला')).toContain('Sorry');
    handleUtterance('Read or sound alerts');
    expect(handleUtterance('the second one')).toContain('Sorry');
    expect(location.hash).toBe('');
    handleUtterance('Sound alerts');
    expect(location.hash).toBe('/sound');
  });
  it('expires choices and ignores callbacks belonging to another owner, task or revision', () => {
    vi.useFakeTimers();
    handleUtterance('Read or describe');
    const before = getTask();
    for (const patch of [{ revision: 0 }, { owner: 'elsewhere' }, { id: -1 }]) {
      const next = dispatchTask({ ...taskToken(before), ...patch, type: 'select', index: 1 });
      expect(next).toBe(before);
    }
    vi.advanceTimersByTime(60_000);
    expect(getTask().result?.kind).toBe('expired');
    expect(handleUtterance('the second one')).toContain('Sorry');
  });
  it('skips steps and refuses an observation after pause', () => {
    const t = createTask(1, 'read', 'appointment', ['read', 'route']);
    const moved = reduceTask(t, { ...taskToken(t), type: 'skip' });
    expect(moved.step).toBe(1);
    const paused = reduceTask(moved, { ...taskToken(moved), type: 'pause' });
    expect(paused.status).toBe('paused');
    expect(reduceTask(paused, { ...taskToken(moved), type: 'choices', options: [{ id: 'a', label: 'Old' }] })).toBe(paused);
    const resumed = reduceTask(paused, { ...taskToken(paused), type: 'resume' });
    expect(resumed.status).toBe('running');
    expect(resumed.choices).toEqual([]);
  });
  it('cancels on danger and never replays the old selection after clearing', () => {
    startTask('ask', 'Choose a tool');
    handleUtterance('read or describe');
    feedback.replace('map', [{ key: 'kerb', priority: Priority.DANGER, risk: 1, message: 'Reported kerb', haptic: 'stop' }]);
    expect(getTask().result?.kind).toBe('cancelled');
    expect(getTask().choices).toEqual([]);
    feedback.clear('map');
    expect(handleUtterance('the second one')).toContain('Sorry');
  });
});
