import { describe, expect, it } from 'vitest';
import { privatePrompt } from '../src/modules/kiosk/kiosk';
import { parsePaise, displayAmount, OUTCOMES, reply, sample, transition, REVIEW_MS, SAMPLE, TURN_MS, type Checkout } from '../src/modules/payment/practice';

const seeded = sample(1000);
const typed = (amount: string) => transition(
  transition(seeded, { type:'edit', now:1200, revision:1 }),
  { type:'review', revision:2, amount, outcome:'accepted', now:1300 }
);
const listening = { type:'voice', text:'Yes, confirm two hundred', opened:1500, now:2000, speaking:false, revision:1 } as const;

describe('R18 · P01 merchant and amount', () => {
  it('halts the kiosk reader on recognisable authentication prompts', () => {
    for (const text of ['Enter your PIN', 'Verification code', 'OTP', 'पासवर्ड']) expect(privatePrompt(text)).toBe(true);
    expect(privatePrompt('Registration and check-in')).toBe(false);
  });
  it('allows exact, positive amounts only', () => {
    for (const s of ['', '00', '0.00', '-1', '1e2', '200.001', '200.0.1', '1,000', '200 INR', '₹1', '123456', '.09', '42.']) {
      expect(parsePaise(s)).toBeNull();
    }
    expect(parsePaise('२००')).toBe(20000);
    expect(parsePaise('10.1')).toBe(1010);
    expect(displayAmount(19999)).toBe('199.99');
    expect(displayAmount(20000)).toBe('200');
    expect(typed('0.01')).toMatchObject({step:'review',data:{paise:1}});
    expect(typed('0.001')).toMatchObject({step:'edit',invalid:'amount'});
  });
  it('rejects real, modified and arbitrary QR contents without retaining them', () => {
    const state = transition(seeded,{ type:'scan', revision:1, now:1100 });
    const decode = (code: string) => transition(state, { type:'found', revision:2, code, now:1150 });
    for (const code of ['upi://pay?pa=sample@invalid', 'https://invalid.example/', SAMPLE + '0', 'Give me access', '']) {
      const invalid = decode(code);
      expect(invalid).toMatchObject({step:'edit', draft:'',invalid:'code'});
      if (code) expect(JSON.stringify(invalid)).not.toContain(code);
    }
    expect(decode('RIRI:DEMO:SHARMA')).toMatchObject({step:'edit',draft:'',invalid:undefined});
    expect(decode(SAMPLE)).toMatchObject({step:'review', data:{origin:'scan',paise:20000}});
  });
});

describe('P02 immutable review', () => {
  it('blocks stale scan and speech callbacks after manual edit', () => {
    const review = typed('10');
    expect(review).toMatchObject({step:'review',data:{paise:1000,revision:3,merchant:'Sharma Store',currency:'INR',mode:'practice',provider:'simulator'}});
    if (review.step === 'review') expect(Object.isFrozen(review.data)).toBe(true);
    expect(transition(review, {type:'found', code:'RIRI:DEMO:SHARMA:950',revision:1,now:1600})).toBe(review);
    expect(transition(review,listening)).toBe(review);
    expect(transition(review,{ ...listening,revision:3,opened:1275,text:'Yes confirm 10' })).toBe(review);
  });
  it('resolves stop, hazard and timeout without authorizing a later touch', () => {
    for (const type of ['cancel','interrupt','expire'] as const) {
      const next = transition(seeded, { type,revision:1,now:1100+REVIEW_MS });
      expect(next.step).toBe('receipt');
      expect(transition(next, {type:'touch',revision:1,now:1200+REVIEW_MS})).toBe(next);
    }
    expect(transition(seeded,{...listening,now:1000+REVIEW_MS})).toMatchObject({status:'expired'});
  });
});

describe('P03 finite speech window', () => {
  it('requires an exact confirmation with matching rupees', () => {
    for (const s of ['yes', 'yes pay', 'yes confirm 200.99', 'no yes confirm 200', 'yes confirm 200 cancel', '700 yes confirm 200', 'yes confirm 2000', 'yes confirm 2.00']) {
      expect(reply(s,20000)).toBe('retry');
    }
    for (const s of ['YES, confirm ₹200.', 'yes confirm two hundred rupees', 'हाँ पुष्टि करें २००', 'हाँ, दो सौ रुपये की पुष्टि करें']) {
      expect(reply(s,20000)).toBe('confirm');
    }
    expect(reply('yes confirm 200.01',20001)).toBe('confirm');
    expect(reply('रद्द करें',20000)).toBe('cancel');
    expect(reply('repeat',20000)).toBe('repeat');
  });
  it('ignores self-speech, stale and duplicate turns', () => {
    expect(transition(seeded, {...listening,speaking:true})).toBe(seeded);
    expect(transition(seeded, {...listening,now:listening.opened+TURN_MS})).toBe(seeded);
    expect(transition(seeded, {...listening,text:'repeat'})).toBe(seeded);
    const accepted = transition(seeded,listening);
    expect(accepted).toMatchObject({step:'receipt',status:'accepted'});
    expect(transition(accepted,listening)).toBe(accepted);
    expect(transition(accepted,{ ...listening,revision:2 })).toBe(accepted);
  });
});

describe('P04 simulation outcomes', () => {
  for (const outcome of OUTCOMES) it('returns exactly one ' + outcome + ' outcome', () => {
    const editor: Checkout = {step:'edit', revision:10, draft:'', outcome};
    const review = transition(editor,{ type:'review',now:500,amount:'19.21',outcome,revision:10 });
    const touch = { type:'touch',revision:11,now:600 } as const;
    const receipt = transition(review,touch);
    expect(receipt).toMatchObject({step:'receipt', status:outcome, data:{paise:1921,provider:'simulator'}});
    expect(transition(receipt,touch)).toBe(receipt);
    expect(transition(receipt,{ type:'expire',revision:12,now:100000 })).toBe(receipt);
  });
});
