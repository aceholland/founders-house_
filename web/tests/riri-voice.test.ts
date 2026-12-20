import { afterEach, describe, expect, it, vi } from 'vitest';
import { stopAll } from '../src/core/feedback';
import { getProfile, resetProfile } from '../src/core/profile';
import { currentResources, ownResource, releaseResources } from '../src/core/resources';
import { listen } from '../src/core/speech';
import { isSpokenStop, parseCommand, parseDetail } from '../src/core/router';
import { alertWords, matchAlertWord } from '../src/core/keywords';
import { detailVoiceActions, handleUtterance, matchAction, reviewAmount, startVoiceControl } from '../src/core/voice';

afterEach(() => {
  stopAll();
  resetProfile();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Voice access', () => {
  it.each(['start seeing', 'Riri, see with Riri', 'open see', 'open live vision'])('routes “%s” to live vision', phrase => {
    vi.stubGlobal('location', { hash:'' });
    handleUtterance(phrase);
    expect(location.hash).toBe('/see');
  });

  it('keeps unrelated and negative requests out of live camera entry', () => {
    expect(parseCommand('do not start seeing').kind).toBe('decline');
    expect(parseCommand('open live vision and tap payments').kind).toBe('unknown');
    expect(parseCommand('read my WhatsApp messages')).toMatchObject({ kind:'unknown', unsupported:true });
    expect(parseCommand('open walk')).toMatchObject({ kind:'open', tool:'guide' });
    expect(parseCommand('pay')).toEqual({ kind:'checkout' });
  });

  it('requires an active review and rejects ambiguous amounts without falling back to other screens', () => {
    vi.stubGlobal('location', {hash:'#/see'});
    expect(reviewAmount('Riri, amount 280.50')).toBe('280.50');
    expect(reviewAmount('Amount 2.345')).toBeNull();
    expect(reviewAmount('Amount 200 30')).toBeNull();
    expect(reviewAmount('Amount -28')).toBeNull();
    expect(reviewAmount('Amount two hundred')).toBe('two hundred');
    expect(reviewAmount('राशि ₹२००.५० रुपये')).toBe('200.50');
    expect(reviewAmount('रकम दो सौ रुपये')).toBe('दो सौ');
    expect(reviewAmount('Amount ₹25 rupees')).toBe('25');
    expect(reviewAmount('रकम २० और ५०')).toBeNull();
    expect(handleUtterance('open payment app')).toContain('unavailable');
    expect(handleUtterance('scan and pay')).toContain('unavailable');
    expect(location.hash).toBe('#/see');
    expect(handleUtterance('Stop all')).toBe('Stopped everything.');
  });

  it('opens setup and tools and changes accessibility preferences from outside Settings', () => {
    vi.stubGlobal('location', {hash:''});
    handleUtterance('Open all 13 tools');
    expect(location.hash).toBe('/tools');
    handleUtterance('Set up Riri');
    expect(location.hash).toBe('/setup');
    handleUtterance('Turn on high contrast');
    handleUtterance('reduce motion');
    handleUtterance('large text on', 'ask');
    expect(getProfile()).toMatchObject({contrast:true, reducedMotion:true, largeText:true, voiceControl:false});
    handleUtterance('turn high contrast off');
    expect(getProfile().contrast).toBe(false);
    handleUtterance("Don't enable high contrast");
    expect(getProfile().contrast).toBe(false);
  });

  it('accepts named optional details only inside a registered screen', () => {
    const save = vi.fn();
    const say = vi.fn();
    const actions = detailVoiceActions(save, say);
    for (const text of ['My name is Asha Rao.', 'My trusted contact is Dev', 'Contact number plus 91 98765 43210']) {
      const match = matchAction(text, actions)!;
      expect(match.action.acceptsRest).toBe(true);
      match.action.run(match.rest);
    }
    expect(save.mock.calls).toEqual([['wakeName','Asha Rao'], ['contactName','Dev'], ['contactPhone','+919876543210']]);
    expect(say.mock.calls.flat().join(' ')).not.toContain('98765');
    expect(parseDetail('contactPhone', 'one two three four five six seven eight')).toBe('12345678');
    expect(parseDetail('contactPhone', '१४४१२३४५६७')).toBe('1441234567');
    expect(parseDetail('contactPhone', '23')).toBeNull();
    expect(parseDetail('wakeName', 'रीना है')).toBe('रीना');
    expect(parseDetail('wakeName', '12345')).toBeNull();
    expect(parseCommand('My name is Asha').kind).toBe('unknown');
  });
});

describe('Spoken stop during any recognition session', () => {
  it('resumes opted-in voice after leaving captions, unless Stop all cancels the restart', () => {
    vi.useFakeTimers();
    const started = vi.fn();
    vi.stubGlobal('window', {SpeechRecognition: class {start = started; abort() {}}});
    startVoiceControl();
    listen({continuous:true, onText:vi.fn()});
    releaseResources('route');
    vi.advanceTimersByTime(500);
    expect(started).toHaveBeenCalledTimes(3);
    expect(currentResources()).toEqual(['microphone']);
    listen({continuous:true, onText:vi.fn()});
    releaseResources('route');
    stopAll();
    vi.advanceTimersByTime(500);
    expect(started).toHaveBeenCalledTimes(4);
    expect(currentResources()).toEqual([]);
  });

  it.each(['Stop', 'Stop all please!', 'Riri, stop everything.', 'रुको', 'सब बंद करो', 'stop captions'])(
    'intercepts “%s” without consuming unrelated dictation', phrase => {
      vi.useFakeTimers();
      const started = vi.fn();
      let send!: (event: unknown) => void;
      vi.stubGlobal('window', { SpeechRecognition:class {
        onresult!: (event: unknown) => void;
        start() { send = this.onresult; started(); }
        abort() {}
      } });
      vi.stubGlobal('location', {hash:'/talk'});
      const emit = (text:string, final=true) => send({resultIndex:0,results:[{0:{transcript:text},isFinal:final}]});
      startVoiceControl();
      const camera = ownResource('camera');
      const onText = vi.fn();
      listen({continuous:true, onText});
      emit('No, wait at the bus stop.');
      emit('stop',false);
      expect(camera.active).toBe(true);
      emit(phrase);
      expect(currentResources()).toEqual([]);
      expect(onText.mock.calls).toEqual([['No, wait at the bus stop.',true],['stop',false]]);
      expect(location.hash).toBe('/stopped');
      emit('I should never be saved');
      vi.advanceTimersByTime(5000);
      expect(started).toHaveBeenCalledTimes(2);
      expect(onText).toHaveBeenCalledTimes(2);
      expect(vi.getTimerCount()).toBe(0);
    });
  it.each(['bus stop','do not stop','no','the word is stop','stoplight','never','रुकना मत'])('preserves “%s” in captions', text => {
    expect(isSpokenStop(text)).toBe(false);
  });
});

describe('Spoken word alerts', () => {
  it('matches names and configured phrases without substrings or unsolicited SOS', () => {
    expect(matchAlertWord('Sasha Rao waved.', 'Asha Rao', 'SOS')).toBeUndefined();
    expect(matchAlertWord('Asha Rao, come in.', 'Asha Rao', '')).toMatchObject({ haptic:'name' });
    expect(matchAlertWord('अरे, रीना जी!', 'रीना', '')).toMatchObject({ haptic:'name' });
    expect(matchAlertWord('The nearest reception desk', '', 'reception desk')).toMatchObject({ haptic:'custom' });
    expect(matchAlertWord('The bus stopped', '', 'bus stop')).toBeUndefined();
    expect(matchAlertWord('SOS', '', '')).toBeUndefined();
    expect(matchAlertWord('S. O. S., Asha!', 'Asha', 'SOS')).toEqual({message:'Heard SOS',haptic:'custom'});
    expect(alertWords('SOS, sos; stop all, A, , बीस, बीस, all aboard')).toEqual(['SOS','बीस','all aboard']);
  });
});
