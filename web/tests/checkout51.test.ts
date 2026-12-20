import { describe, it, expect } from 'vitest';
import { singleSpokenAmount, parseBankCode, canHandoff, bankQrIssue, purposeOf } from '../src/modules/see/checkout';
import { reply, sample, transition, TURN_MS } from '../src/modules/payment/practice';

describe('Riri 5.1 payment review',()=>{
  it.each([
    ['one hundred thirty-five rupees and six paise','135.06'],
    ['two thousand five hundred and twenty rupees','2520.00'],
    ['₹२००.५०','200.50'],
    ['दो सौ रुपये और पचास पैसे','200.50'],
    ['एक हजार दो सौ पचास','1250.00'],
    ['0 rupees and 1 paisa','0.01']
  ])('understands one explicit amount in %s',(s,a)=>expect(singleSpokenAmount(s)).toBe(a));
  it.each(['200 or 300','-2','200 300','one hundred and','200 rupees 20','100.001','1e2','दो या तीन','200.01 rupees and 2 paise','zero','two hundred please'])('refuses ambiguous amount %s',s=>expect(singleSpokenAmount(s)).toBeNull());
  it('accepts an exact practice response only during the active voice turn',()=>{
    expect(reply('yes pay one hundred thirty-five rupees and six paise',13506)).toBe('confirm');
    expect(reply('हाँ दो सौ रुपये और पचास पैसे',20050)).toBe('confirm');
    for(const s of ['yes','हाँ','yes 2','yes confirm ₹200 no','yes 200 and 20'])expect(reply(s,20000)).toBe('retry');
    const start=sample(0);
    const turn={type:'voice' as const,revision:1,opened:100,speaking:false,text:'yes 200',now:500};
    expect(transition(start,{...turn,now:100+TURN_MS})).toBe(start);
    expect(transition(start,turn)).toMatchObject({step:'receipt',status:'accepted'});
  });
  it('revokes old scans when a new scan starts',()=>{
    const scan=transition(sample(0),{type:'scan',revision:1,now:50});
    const retry=transition(scan,{type:'scan',revision:2,now:100});
    expect(transition(retry,{type:'found',code:'RIRI:DEMO:SHARMA:200',revision:2,now:200})).toBe(retry);
  });
  it('binds manual input to the review and rejects duplicate, invalid and order fields',()=>{
    const code='upi://pay?pa=demo@invalid&pn=Practice+Only&cu=INR';
    const draft=parseBankCode(code,1)!;
    expect(canHandoff(draft,2)).toBe(false);
    const withAmount={...draft,amount:'200.00'};
    expect(canHandoff(withAmount,2)).toBe(true);
    expect(purposeOf(withAmount)).not.toBe(purposeOf({...withAmount,amount:'100.00'}));
    expect(parseBankCode('UPI://PAY?PA=demo@invalid&PN=Demo&AM=33&CU=inr')).toMatchObject({amount:'33.00',pn:'Demo'});
    for(const extra of ['&tr=private','&am=0','&am=2&am=3','&AM=2&am=3','&pa=other@invalid','&PA=other@invalid','&sign=private']){
      expect(parseBankCode(code+extra)).toBeNull();
      expect(bankQrIssue(code+extra)).not.toMatch(/demo|invalid@|private/);
    }
    expect(bankQrIssue(code+'&tr=private')).toContain('order');
    expect(bankQrIssue(code+'&am=0')).toContain('amount');
  });
});
