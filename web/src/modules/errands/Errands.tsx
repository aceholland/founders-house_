import { Capacitor, registerPlugin } from '@capacitor/core';
import { useEffect, useRef, useState } from 'react';
import { feedback, onStopAll, Priority, useCaption } from '../../core/feedback';
import { useRoute } from '../../core/nav';
import { speak, stopSpeaking } from '../../core/speech';
import { useVoiceActions } from '../../core/voice';
import { Button, Card, Field, More, Note, Screen, Segmented, Toggle } from '../../ui/kit';
import { blank, comparePacks, currentReview, emptyLine, Kind, Line, Plan, providers, Review, reviewPlan } from './plan';

const native = registerPlugin<{
  available():Promise<{providers:string[]}>;
  review(value:Review):Promise<{opened:boolean}>;
  cancel():Promise<void>;
}>('RiriErrands');
const modes: {value:Kind;label:string}[] = [
  {value:'ride',label:'Ride'},{value:'shop',label:'Shopping'},{value:'meal',label:'Meal'}
];
const needs=['Step-free pickup point','Ramp or wheelchair lift','Space for a folded chair',
  'Ride seated in my wheelchair','Help getting in and out','Room for a guide dog'];
function mode(value:string|null):Kind {
  return value==='shop'||value==='shopping'?'shop':value==='meal'||value==='food'?'meal':'ride';
}

function BasketSample() {
  const [sample,setSample]=useState('');
  return <div>
    <button type="button" className="btn btn-secondary" id="errands-sample"
      onClick={()=>setSample(reviewPlan({...blank('shop'),items:[{name:'Milk 1 L',count:'3',price:'20.35'}],fees:'0.05'}).summary)}>
      Try sample basket
    </button>
    {sample && <p id="errands-example" role="status">Example only · {sample} Your own list is unchanged.</p>}
  </div>;
}

function PriceComparison() {
  const [unit,setUnit]=useState('g');
  const [a,editA]=useState(''), [b,editB]=useState(''), [x,sizeA]=useState(''), [y,sizeB]=useState('');
  const result=comparePacks(a,x,b,y);
  return <More title="Compare two packs">
    <p>Use the same unit for both pack sizes. Enter each whole pack price.</p>
    <Segmented label="Unit" value={unit} onChange={setUnit} options={[
      {label:'Grams',value:'g'},{label:'Millilitres',value:'ml'},{label:'Pieces',value:'pieces'}
    ]}/>
    <div className="two-col">
      <Field label="Pack A price (₹)" inputMode="decimal" value={a} onChange={editA}/>
      <Field label={`A size (${unit})`} inputMode="numeric" value={x} onChange={sizeA}/>
      <Field label="Pack B price (₹)" inputMode="decimal" value={b} onChange={editB}/>
      <Field label={`B size (${unit})`} inputMode="numeric" value={y} onChange={sizeB}/>
    </div>
    <p id="errands-comparison" role="status">{result ? `${result.winner==='equal'?'Same unit price':'Pack '+result.winner+' costs less per unit'}. Per 100 ${unit}, A is about ${result.a} and B is about ${result.b}.`
      : 'Enter both prices and positive whole sizes.'}</p>
  </More>;
}

export default function Errands() {
  const route=useRoute();
  const initial=mode(route.params.get('kind'));
  const [plans,setPlans]=useState<Record<Kind, Plan>>(()=>({ride:blank('ride'),shop:blank('shop'),meal:blank('meal')}));
  const [kind,setKind]=useState(initial);
  const [available,setAvailable]=useState<string[]>([]);
  const [message,setMessage]=useState('');
  const [review,setReview]=useState<Review|null>(null);
  const [pending,setPending]=useState(false);
  const [comparisonKey,setComparisonKey]=useState(0);
  const generation=useRef(0);
  const reviewing=useRef(false);
  const talking=useRef(false);
  const preview=useRef<HTMLHeadingElement>(null);
  const live=Capacitor.getPlatform()==='android' && Capacitor.isPluginAvailable('RiriErrands');
  const {event}=useCaption();
  const plan=plans[kind];
  const ride=kind==='ride',meal=kind==='meal';
  const provider=providers.find(p=>p.id===plan.provider)!;
  const installed=available.includes(provider.id);

  function silence() {
    if(talking.current && !feedback.current)stopSpeaking();
    talking.current=false;
  }
  function read(text:string) {
    if(feedback.current)return;
    const id=generation.current;
    talking.current=true;
    void speak(text,{interrupt:true,force:true}).finally(()=>{if(generation.current===id)talking.current=false;});
  }
  function cancel() {
    generation.current++;
    if(reviewing.current && live)void native.cancel().catch(()=>{});
    reviewing.current=false;
    setPending(false);
    setReview(null);
    silence();
  }
  function select(next:Kind) {cancel(); setMessage(''); setKind(next);}
  function edit(fields:Partial<Plan>) {
    cancel(); setMessage('');
    setPlans(prev=>({...prev,[kind]:{...prev[kind],...fields}}));
  }
  function editLine(i:number,field:Partial<Line>) {
    edit({items:plan.items.map((item,j)=>i===j?{...item,...field}:item)});
  }
  useEffect(()=>{select(initial);},[initial]);
  useEffect(()=>{
    let alive=true;
    const update=()=>{
      if(document.hidden){cancel();return;}
      if(!live)return;
      native.available().then(s=>{if(alive)setAvailable(s.providers);}).catch(()=>{if(alive)setAvailable([]);});
    };
    update();
    const off=onStopAll(cancel);
    document.addEventListener('visibilitychange',update);
    return ()=>{alive=false;off();document.removeEventListener('visibilitychange',update);cancel();};
  },[]);
  useEffect(()=>{
    if(!review)return;
    preview.current?.focus();
    const timer=setTimeout(()=>{cancel();setMessage('Review expired. Check the details again.');},Math.max(0,review.expires-Date.now()));
    return ()=>clearTimeout(timer);
  },[review]);
  useEffect(()=>{if(event && event.priority>=Priority.WARNING)cancel();},[event]);
  function prepare(aloud=false) {
    if((feedback.current && feedback.current.priority>=Priority.WARNING) || reviewing.current || document.hidden)return;
    cancel();
    try{
      const next=reviewPlan(plan);
      setReview(next);setMessage('');
      if(aloud)read(next.summary);
    }catch(e){
      const problem=e instanceof Error?e.message:'Check the details.';
      setMessage(problem);
      if(aloud)read(problem);
    }
  }

  async function request() {
    if(reviewing.current || !live || document.hidden || !review || (feedback.current && feedback.current.priority>=Priority.WARNING))return;
    if(!currentReview(review,plan,available)) {cancel();setMessage('Review again or choose an installed app.');return;}
    const id=++generation.current;
    reviewing.current=true; setPending(true); setMessage('');
    silence();
    try{
      const result=await native.review(review);
      if(generation.current===id)setMessage(result.opened ? 'Use '+provider.name+' for availability, payment and status.' : 'Cancelled or expired. No request submitted.');
    }catch{
      if(generation.current===id)setMessage('Could not open '+provider.name+'. Stop screen sharing or playback captions, check the app and review again.');
    }finally{
      if(generation.current===id){reviewing.current=false;setReview(null);setPending(false);}
    }
  }

  useVoiceActions('Errands',[
    {say:['ride plan','plan a ride'],run:()=>select('ride')},
    {say:['shopping list','shopping plan'],run:()=>select('shop')},
    {say:['meal plan','food list'],run:()=>select('meal')},
    {say:['set pickup'],acceptsRest:true,run:address=>{if(ride && address)edit({pickup:address});}},
    {say:['set destination','delivery address'],acceptsRest:true,run:address=>{if(address)edit({destination:address});}},
    {say:['add item'],acceptsRest:true,run:name=>{
      if(!name||ride)return;
      const i=plan.items.findIndex(row=>!row.name.trim());
      if(i>=0)editLine(i,{name});
      else if(plan.items.length<12)edit({items:[...plan.items,{...emptyLine(),name}]});
    }},
    {say:['read my list','read plan','review my ride','read my order'],run:()=>prepare(true)},
    {say:['cancel review'],run:cancel}
  ]);

  return <Screen title="Errands" subtitle="Prepare a ride, shopping list or meal" icon="route" tone="movement">
    <Segmented label="Plan" value={kind} onChange={select} options={modes}/>
    <Card>
      {kind==='shop' && !review && <BasketSample key={comparisonKey}/>}
      <div className="field">
        <label htmlFor="errand-app">Provider</label>
        <select id="errand-app" value={plan.provider} onChange={e=>edit({provider:e.target.value})}>
          {providers.filter(p=>p.kind===kind).map(p=><option value={p.id} key={p.id}>
            {p.name}{live && available.includes(p.id)?' · installed':''}
          </option>)}
        </select>
      </div>
      {ride?<>
        <Field label="Pickup address" value={plan.pickup} onChange={pickup=>edit({pickup})}/>
        <Field label="Destination address" value={plan.destination} onChange={destination=>edit({destination})}/>
        <Field label="Quoted fare (₹, optional)" inputMode="decimal" value={plan.fare} onChange={fare=>edit({fare})}/>
        <More title="Vehicle and pickup needs">
          <p>Use this checklist when speaking to the provider. Confirm space, boarding and assistance directly.</p>
          {needs.map(item=><Toggle key={item} label={item} checked={plan.needs.includes(item)}
            onChange={on=>edit({needs:on?[...plan.needs,item]:plan.needs.filter(n=>n!==item)})}/>)}
        </More>
      </>:<>
        <Field label={meal?'Restaurant (optional)':'Seller (optional)'} value={plan.venue} onChange={venue=>edit({venue})}/>
        {plan.items.map((item,i)=><fieldset key={i} id={`errands-item-${i}`} style={{minWidth:0,margin:'12px 0',border:'1px solid currentColor',borderRadius:16}}>
          <legend>{meal?'Dish':'Item'} {i+1}</legend>
          <Field label={meal?'Dish and size':'Product and pack size'} value={item.name} onChange={name=>editLine(i,{name})}/>
          <div className="two-col">
            <Field label="Quantity" inputMode="numeric" value={item.count} onChange={count=>editLine(i,{count})}/>
            <Field label="Price each (₹)" inputMode="decimal" value={item.price} onChange={price=>editLine(i,{price})}/>
          </div>
          {plan.items.length>1 && <Button kind="ghost" label={`Remove item ${i+1}`} onClick={()=>edit({items:plan.items.filter((_,j)=>i!==j)})}>Remove</Button>}
        </fieldset>)}
        <Button icon="plus" disabled={plan.items.length>=12} onClick={()=>edit({items:[...plan.items,emptyLine()]})}>Add item</Button>
        <Field label="All fees and tax (₹, if known)" inputMode="decimal" value={plan.fees} onChange={fees=>edit({fees})}/>
        <Field label="Delivery address (optional)" value={plan.destination} onChange={destination=>edit({destination})}/>
      </>}
      <Field label={ride?'Pickup notes':meal?'Dietary and delivery notes':'Delivery and substitution notes'} value={plan.note} onChange={note=>edit({note})}/>
      <p className="small muted">{ride?'Only pickup and destination are shared after confirmation. Verify both pins, vehicle and fare in Uber.':
        'Prices are your entries. Leave unknown prices blank. The list stays here for you to enter in '+provider.name+'. Check substitutions, fees and delivery there.'}</p>
      {meal && <Note>Confirm ingredients and allergen handling with the restaurant before ordering.</Note>}
      <div className="button-row">
        <button id="review-plan" type="button" className="btn btn-primary" onClick={()=>prepare()}>Review plan</button>
        <Button icon="sound" onClick={()=>prepare(true)}>Read aloud</Button>
      </div>
      {message && <p role="status">{message}</p>}
    </Card>
    {review && <Card>
      <h2 className="card-title" tabIndex={-1} ref={preview}>Check before opening</h2>
      <p id="errand-summary" style={{overflowWrap:'anywhere'}}>{review.summary}</p>
      <p>Changes need a new review. Only {provider.name} can confirm a {ride?'ride':'purchase'}.</p>
      {!live ? <Note>Provider handoff requires Riri 5.2 on Android.</Note> :
        !installed ? <Note>{provider.name} is unavailable on this phone.</Note> :
          <Button kind="primary" disabled={pending} onClick={request}>Confirm opening {provider.name}</Button>}
      <Button kind="ghost" onClick={cancel}>Cancel review</Button>
    </Card>}
    {!ride && <PriceComparison key={kind+comparisonKey}/>}
    <Button kind="ghost" onClick={()=>{edit(blank(kind));setComparisonKey(v=>v+1);}}>Clear this plan</Button>
    <Note>Plans last until you leave this screen. Riri does not book, place orders, submit payments or track status.</Note>
  </Screen>;
}
