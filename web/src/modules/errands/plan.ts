export type Kind = 'ride'|'shop'|'meal';
export const providers = [
  {id:'uber',name:'Uber',kind:'ride'},
  {id:'blinkit',name:'Blinkit',kind:'shop'},
  {id:'flipkart',name:'Flipkart',kind:'shop'},
  {id:'swiggy',name:'Swiggy',kind:'meal'},
  {id:'zomato',name:'Zomato',kind:'meal'}
] as const;
export type Line = { name:string; count:string; price:string };
export type Plan = {
  kind:Kind; provider:string; pickup:string; destination:string; needs:string[];
  fare:string; venue:string; items:Line[]; fees:string; note:string;
};
export interface Review {
  provider:string; kind:Kind; summary:string; pickup:string; destination:string; expires:number;
}
export const emptyLine = ():Line => ({name:'',count:'1',price:''});
export function blank(kind:Kind):Plan {
  return {kind, provider:providers.find(p=>p.kind===kind)!.id, pickup:'',destination:'',needs:[],fare:'',
    venue:'',items:[emptyLine()],fees:'',note:''};
}
export function paise(value:string) {
  const m = value.trim().match(/^₹?\s*(0|[1-9]\d{0,5})(?:\.(\d{1,2}))?$/);
  return m ? Number(m[1])*100 + Number((m[2]??'').padEnd(2,'0')) : null;
}
export const rupees = (value:number) => '₹'+Math.floor(value/100)+'.'+String(value%100).padStart(2,'0');

function check(value:string,n:number,name:string) {
  const text=value.trim();
  if (!text || text.length>n || /[\p{Cc}\p{Cf}]/u.test(text)) throw new Error('Check '+name+'.');
  return text;
}
function amount(value:string) {
  if (!value.trim()) return null;
  const cost=paise(value);
  if (cost===null) throw new Error('Use a rupee amount with up to two decimal places.');
  return cost;
}

export function reviewPlan(plan:Plan, now=Date.now()): Review {
  const provider=providers.find(p=>p.kind===plan.kind && p.id===plan.provider);
  if(!provider) throw new Error('Choose a provider.');
  const details=[provider.name+'.'];
  let pickup='',destination='';
  if(plan.kind==='ride') {
    pickup=check(plan.pickup,180,'the pickup address');
    destination=check(plan.destination,180,'the destination');
    if(pickup.toLowerCase()===destination.toLowerCase())throw new Error('Pickup and destination match. Check both addresses.');
    details.push('From '+pickup+'. To '+destination+'.');
    const fare=amount(plan.fare);
    details.push(fare===null?'Fare unknown.':'Fare you entered '+rupees(fare)+'.');
    if(plan.needs.length)details.push('Confirm with the driver. '+plan.needs.map(v=>check(v,90,'the vehicle request')).join(', ')+'.');
    details.push('Vehicle suitability and trip status are unverified.');
  } else {
    if(!plan.items.length || plan.items.length>12)throw new Error('Add up to twelve items.');
    if(plan.venue.trim())details.push((plan.kind==='meal'?'Restaurant ':'Seller ')+check(plan.venue,90,'the seller')+'.');
    const fees=amount(plan.fees);
    let subtotal=0, priced=true;
    for (const row of plan.items) {
      const name=check(row.name,70,'each item name');
      if(!/^[1-9]\d?$/.test(row.count))throw new Error('Quantity must be a whole number from 1 to 99.');
      const cost=amount(row.price);
      const count=Number(row.count);
      if (cost===null) priced=false;
      else subtotal+=cost*count;
      details.push(count+' × '+name+(cost===null?', price unknown.':', '+rupees(cost)+' each, '+rupees(cost*count)+'.'));
    }
    if(priced)details.push('Items '+rupees(subtotal)+'.');
    details.push(fees===null?'Fees unknown.':'Fees and tax '+rupees(fees)+'.');
    details.push(priced && fees!==null ? 'Entered total '+rupees(subtotal+fees)+'.' : 'Final total unknown.');
    details.push(plan.destination.trim()?'Delivery to '+check(plan.destination,180,'the delivery address')+'.':'Delivery address unselected.');
  }
  if(plan.note.trim())details.push('Your note. '+check(plan.note,180,'the note')+'.');
  const summary=details.join(' ');
  if(summary.length>2800)throw new Error('Shorten your list.');
  return {provider:plan.provider,kind:plan.kind,pickup,destination,summary,expires:now+90_000};
}

export function currentReview(review:Review, plan:Plan, installed:string[], now=Date.now()) {
  if(!installed.includes(review.provider) || !Number.isFinite(review.expires) ||
      now>=review.expires || now<review.expires-90_000)return false;
  try {
    const current=reviewPlan(plan,now);
    return current.kind===review.kind && current.provider===review.provider && current.summary===review.summary &&
      current.pickup===review.pickup && current.destination===review.destination;
  } catch { return false; }
}

/** Both amounts are sizes in the same chosen unit. Compare integer cross-products
 * so rounding a rupee value never changes the cheaper choice. */
export function comparePacks(priceA:string,sizeA:string,priceB:string,sizeB:string) {
  const a=paise(priceA),b=paise(priceB);
  const valid=(q:string)=>/^[1-9]\d{0,5}$/.test(q);
  if(a===null||b===null||!valid(sizeA)||!valid(sizeB)) return null;
  const x=Number(sizeA),y=Number(sizeB);
  const delta=a*y-b*x;
  return {winner:delta===0?'equal':delta<0?'A':'B',a:rupees(Math.round(a*100/x)),b:rupees(Math.round(b*100/y))};
}
