// One local, fictional merchant. There is deliberately no URI, payment credential,
// provider client, or raw QR field in this state machine.
export const SAMPLE = 'RIRI:DEMO:SHARMA:200';
export const OUTCOMES = ['accepted', 'declined', 'failed', 'pending', 'unknown'] as const;
export type Outcome = typeof OUTCOMES[number];
export const REVIEW_MS = 60_000;
export const TURN_MS = 10_000;
type Review = Readonly<{
  merchant: 'Sharma Store';
  currency: 'INR';
  mode: 'practice';
  provider: 'simulator';
  origin: 'sample' | 'typed' | 'scan';
  paise: number;
  outcome: Outcome;
  revision: number;
  expires: number;
}>;
type Receipt = Outcome | 'cancelled' | 'expired' | 'interrupted';
export type Checkout =
  | { step: 'scan'; revision: number }
  | { step: 'edit'; revision: number; draft: string; outcome: Outcome; invalid?: 'code' | 'amount' }
  | { step: 'review'; revision: number; data: Review }
  | { step: 'receipt'; revision: number; status: Receipt; data?: Review };

export type Event = { revision: number; now: number } & (
  | { type: 'cancel' | 'interrupt' | 'edit' | 'sample' | 'scan' | 'expire' | 'touch' }
  | { type: 'found'; code: string }
  | { type: 'review'; amount: string; outcome: Outcome }
  | { type: 'voice'; text: string; opened: number; speaking: boolean }
);

const normalizeDigits = (value: string) => value.replace(/[०-९]/g, d => String(d.charCodeAt(0) - 0x966));

/** Positive rupees, up to two decimal places. No floating point rounding. */
export function parsePaise(value: string): number | null {
  const parts = /^(\d{1,5})(?:\.(\d{1,2}))?$/.exec(normalizeDigits(value.trim()));
  if (!parts) return null;
  const amount = Number(parts[1]) * 100 + Number((parts[2] ?? '').padEnd(2, '0'));
  return amount || null;
}

export function displayAmount(paise: number): string {
  return String(Math.floor(paise / 100)) + (paise % 100 ? '.' + String(paise % 100).padStart(2, '0') : '');
}

export function amountForSpeech(paise: number, hindi: boolean) {
  const rupees = Math.floor(paise / 100);
  const fraction = paise % 100;
  if (hindi) return (rupees === 200 ? 'दो सौ' : String(rupees)) + ' रुपये' + (fraction ? ' और ' + fraction + ' पैसे' : '');
  const cash = (rupees === 200 ? 'two hundred' : String(rupees)) + (rupees === 1 ? ' rupee' : ' rupees');
  return cash + (fraction ? ' and ' + fraction + (fraction === 1 ? ' paisa' : ' paise') : '');
}

export function reply(text: string, paise: number): 'confirm' | 'cancel' | 'repeat' | 'retry' {
  const input = normalizeDigits(text).toLowerCase().trim().replace(/[।.!?]$/, '').replace(/[,，] /g, ' ').replace(/\s+/g, ' ');
  if (/^(no|stop|cancel|नहीं|रुको|रद्द|रद्द करें)$/.test(input)) return 'cancel';
  if (/^(repeat|say again|दोहराओ|दोहराएं|फिर से)$/.test(input)) return 'repeat';
  // Fully anchored, including the amount. "yes", partial transcripts, mixed
  // negatives and extra words cannot silently approve a practice review.
  const match = /^(?:yes confirm |(?:हाँ|हां) (?:पुष्टि करें |पक्का )?)₹?\s*(two hundred|दो सौ|\d{1,5}(?:\.\d{1,2})?)(?: rupees?| रुपये| रुपए)?(?: (?:की )?पुष्टि करें)?$/.exec(input);
  if (!match) return 'retry';
  const heard = match[1] === 'two hundred' || match[1] === 'दो सौ' ? 20000 : parsePaise(match[1]);
  return heard === paise ? 'confirm' : 'retry';
}

function review(revision: number, now: number, paise: number, outcome: Outcome, origin: Review['origin']): Checkout {
  return { step: 'review', revision, data: Object.freeze({
    revision, origin, paise, outcome, expires: now + REVIEW_MS, merchant: 'Sharma Store',
    mode: 'practice', provider: 'simulator', currency: 'INR'
  }) };
}

export const sample = (now: number, revision = 1) => review(revision, now, 20000, 'accepted', 'sample');

export function transition(state: Checkout, event: Event): Checkout {
  if (state.revision !== event.revision) return state;
  const revision = state.revision + 1;
  const receipt = (status: Receipt): Checkout => ({
    step: 'receipt', revision, status, data: state.step === 'review' ? state.data : undefined
  });
  if (event.type === 'sample') return sample(event.now, revision);
  if (state.step === 'receipt') return state;
  if (event.type === 'interrupt') return receipt('interrupted');
  if (event.type === 'cancel') return receipt('cancelled');
  if (state.step === 'review' && event.now >= state.data.expires) return receipt('expired');
  if (event.type === 'scan') return { step: 'scan', revision };
  if (event.type === 'edit') return {
    step: 'edit', revision, draft: state.step === 'review' ? displayAmount(state.data.paise) : '',
    outcome: state.step === 'review' ? state.data.outcome : 'accepted'
  };
  if (state.step === 'scan' && event.type === 'found') {
    if (event.code === SAMPLE) return review(revision, event.now, 20000, 'accepted', 'scan');
    const missing = event.code === 'RIRI:DEMO:SHARMA';
    return { step: 'edit', revision, draft: '', outcome: 'accepted', invalid: missing ? undefined : 'code' };
  }
  if (state.step === 'edit' && event.type === 'review') {
    const paise = parsePaise(event.amount);
    if (!paise) return { step: 'edit', revision, draft: '', outcome: event.outcome, invalid: 'amount' };
    return review(revision, event.now, paise, event.outcome, 'typed');
  }
  if (state.step !== 'review') return state;
  if (event.type === 'touch') return receipt(state.data.outcome);
  if (event.type !== 'voice' || event.speaking || event.opened < state.data.expires - REVIEW_MS ||
      event.opened > event.now || event.now - event.opened >= TURN_MS) return state;
  const answer = reply(event.text, state.data.paise);
  if (answer === 'cancel') return receipt('cancelled');
  if (answer === 'confirm') return receipt(state.data.outcome);
  return state;
}
