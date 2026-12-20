export { singleSpokenAmount } from '../payment/amount';
export type BankDraft = { pa:string; pn:string; amount:string; nonce:string; expires:number };
export function inr(value:string):string|null {
  const clean=value.trim().replace(/^₹\s*/,'');
  if (!/^(?:0|[1-9]\d{0,5})(?:\.\d{1,2})?$/.test(clean) || Number(clean)<=0) return null;
  return Number(clean).toFixed(2);
}
// Accept plain address QRs only. Do not rewrite signed links, transaction references,
// mandates or merchant orders as personal transfers.
export function parseBankCode(raw:string,now=Date.now()):BankDraft|null {
  if(raw.length>1024 || !/^upi:\/\/pay\?/i.test(raw) || /[#\r\n]/.test(raw))return null;
  const q=qrFields(raw);
  const names = new Set<string>();
  let invalid=false;
  q.forEach((v,k)=>{
    if(names.has(k)||!['pa','pn','am','cu','mc','tn','mode','orgid','purpose'].includes(k) ||
      /[\p{C}\uFFFD]/u.test(v))invalid=true;
    names.add(k);
  });
  const pa=q.get('pa')??'', pn=(q.get('pn')??'').trim()||pa;
  if(invalid || (q.get('cu')??'INR').toUpperCase()!=='INR' || !/^[a-zA-Z0-9._-]{2,120}@[a-zA-Z][a-zA-Z0-9]{1,63}$/.test(pa)
    || !/^[\p{L}\p{N}\p{M} .@&()'_-]{1,80}$/u.test(pn))return null;
  const amount=q.has('am') ? inr(q.get('am')!) : '';
  if(amount===null)return null;
  return {pa,pn,amount,nonce:Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join(''),expires:now+120000};
}
export function purposeOf(d:BankDraft){return [d.nonce,d.pa,d.pn,d.amount].join('|');}
function qrFields(raw:string){
  const fields=new URLSearchParams();
  const query=new URLSearchParams(raw.slice(raw.indexOf('?')+1,1025));
  // Some printed QRs uppercase field names. Preserve values and duplicates so
  // a second address or amount is rejected even with different capitalization.
  query.forEach((value,key)=>fields.append(key.toLowerCase(),value));
  return fields;
}
/** Explain refusals without logging or repeating untrusted QR contents. */
export function bankQrIssue(raw:string):string{
  if(!/^upi:\/\/pay\?/i.test(raw))return 'This is not a UPI payment code. Scan a UPI address QR.';
  const q=qrFields(raw);
  if(['sign','tr','tid','url','mam'].some(key=>q.has(key)))
    return 'This QR includes an order or special payment terms. Scan it directly in your trusted UPI app.';
  if(q.has('cu')&&q.get('cu')?.toUpperCase()!=='INR')return 'Only payments in Indian rupees are supported. No payment started.';
  if(q.has('am')&&!inr(q.get('am')!))return 'The QR amount is invalid. Ask for a new code or check in your UPI app.';
  return 'Riri could not verify this QR format. Scan it directly in your trusted UPI app.';
}
export function canHandoff(d:BankDraft,now=Date.now()){
  return now<d.expires && now>=d.expires-120000 && inr(d.amount)===d.amount;
}
