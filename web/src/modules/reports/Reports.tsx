import { useEffect, useState } from 'react';
import { onStopAll } from '../../core/feedback';
import { Button, Card, More, Note, Screen, Toggle } from '../../ui/kit';
import { navigate } from '../../core/nav';
import { useVoiceActions } from '../../core/voice';
import { allPins, isFresh, PIN_LABEL, removePin, usePins, type Pin } from '../routes/pins';
import {
  categories, duplicate, kinds, money, parseAmount, PREVIEW_MINIMUM, repairSummary, today, totals, validEntry,
  type Category, type Entry, type Kind
} from './summaries';
import './reports.css';

function repairLabel(pin:Pin){
  return PIN_LABEL[pin.kind]+' · '+new Date(pin.lastConfirmed).toLocaleDateString()+' · area '+
    pin.lat.toFixed(2)+', '+pin.lon.toFixed(2);
}
function ownReports(pins:Pin[]){
  // Never create a reporter identity for this view. An imported file alone
  // does not confer permission to mark a shared barrier repaired.
  let id:string|null;
  try { id=localStorage.getItem('guide.device.v1'); } catch { return []; }
  if(!id || id==='file')return [];
  return pins.filter(p=>p.confirmations.includes(id!) && isFresh(p) && isFresh({...p,confirmations:[id!]}));
}

function Repairs(){
  const pins=usePins();
  const [now,setNow]=useState(Date.now);
  const [target,setTarget]=useState<Pin|null>(null);
  const [message,setMessage]=useState('');
  useEffect(()=>{
    const id=setInterval(()=>setNow(Date.now()),30000);
    return ()=>clearInterval(id);
  },[]);
  const groups=repairSummary(pins,true,now);
  const own=ownReports(pins);
  function closeReport(){
    if(!target)return;
    const available=allPins();
    const selected=ownReports(available).filter(p=>repairLabel(p)===repairLabel(target));
    setTarget(null);
    if(selected.length!==1||selected[0]!==target||available.filter(p=>p.id===target.id).length!==1){
      setMessage('The report changed or the location is ambiguous. Check the exact report in Routes.');return;
    }
    removePin(target.id);
    setNow(Date.now());
    let persisted=false;
    try{
      const saved=JSON.parse(localStorage.getItem('guide.pins.v1')??'null');
      persisted=Array.isArray(saved)&&!saved.some(p=>p?.id===target.id);
    }catch{/* Current view and persistent storage may disagree. */}
    setMessage(persisted?'Local report removed. Recheck the route before travelling.':
      'Removed from the current session. Storage could not be verified. Recheck in Routes.');
  }
  return <div className="stack">
    <Card className="report-repairs">
      <h2 className="card-title">Local repair preview</h2>
      <p>Last 30 days. Groups use the same hazard type and a 0.1 degree grid. Each needs at least {PREVIEW_MINIMUM} neighbourhoods and {PREVIEW_MINIMUM} distinct reporter IDs. Imported files cannot confirm a report.</p>
      {groups.length?<ul>{groups.map(g=><li key={g.area+g.kind}>
        <strong>{PIN_LABEL[g.kind]}</strong> · area {g.area} · {g.sites} affected neighbourhoods
      </li>)}</ul>:<p role="status">No group meets the preview threshold. Small groups and unconfirmed reports stay hidden.</p>}
      <p className="small">This threshold is provisional. Device IDs cannot verify separate households. Sharing stays off pending participant review.</p>
      <Button onClick={()=>navigate('/routes')}>Review local routes</Button>
    </Card>
    <More title="Review a repair you verified">
      <p>This is a private local action. Choose a report you contributed to only if you have checked that the barrier was repaired. Removal affects your local route data.</p>
      {own.length?<div className="field"><label htmlFor="repair-choice">Your report to close</label>
        <select id="repair-choice" value={target?.id??''} onChange={e=>{setTarget(own.find(p=>p.id===e.target.value)??null);setMessage('');}}>
          <option value="">Select one report</option>
          {own.map(p=><option key={p.id} value={p.id}>{repairLabel(p)}</option>)}
        </select>
      </div>:<p>No recent reports from this device are available.</p>}
      {target&&<div className="stack">
        <Note kind="warn">Remove {repairLabel(target)} from local reports? This does not change anyone else’s copy. Removal cannot be undone.</Note>
        <div className="button-row">
          <Button kind="danger" onClick={closeReport}>Confirm repaired and remove</Button>
          <Button onClick={()=>setTarget(null)}>Keep report</Button>
        </div>
      </div>}
      {message&&<p role="status">{message}</p>}
    </More>
  </div>;
}

const entryText=(e:Entry)=>[e.day,e.category,e.kind,money(e.paise)].join(' · ');

function Spending(){
  const [entries,setEntries]=useState<Entry[]>([]);
  const [day,setDay]=useState(today());
  const [amount,setAmount]=useState('');
  const [category,setCategory]=useState<Category>('Food');
  const [kind,setKind]=useState<Kind>('Expense');
  const [editing,setEditing]=useState<number|null>(null);
  const [editingDeletion,setEditingDeletion]=useState<number|null>(null);
  const [review,setReview]=useState<Entry|null>(null);
  const [from,setFrom]=useState(''),[to,setTo]=useState('');
  const [message,setMessage]=useState('');
  const balance=totals(entries,from,to);
  const current:Entry={day,category,kind,paise:parseAmount(amount)??0};
  const repeated=entries.some((e,i)=>i!==editing&&duplicate(e,current));

  function reset(){
    setDay(today());setAmount('');setCategory('Food');setKind('Expense');
    setEditing(null);setEditingDeletion(null);setReview(null);setMessage('');
  }
  function edit(index:number) {
    const e=entries[index];
    reset();setEditing(index);setDay(e.day);setAmount((e.paise/100).toFixed(2));setCategory(e.category);setKind(e.kind);
    document.getElementById('report-amount')?.focus();
  }
  function confirmEntry(){
    if(!review||!duplicate(review,current)||!validEntry(review)||repeated||(entries.length>=200&&editing===null))return;
    setEntries(editing===null?[...entries,review]:entries.map((e,i)=>i===editing?review:e));
    reset();setMessage(editing===null?'Entry added for this session.':'Entry corrected.');
  }
  function remove(i:number){
    if(editingDeletion!==i)return;
    setEntries(entries.filter((_,idx)=>idx!==i));
    reset();setMessage('Entry deleted.');
  }
  return <div className="stack">
    <Card className="report-editor">
      <h2 className="card-title">{editing===null?'Add a manual entry':'Correct entry'}</h2>
      <p>Use amounts and categories only. Do not enter account information or codes. Enter a positive amount for a refund.</p>
      <form className="stack" autoComplete="off" onChange={()=>{setReview(null);setEditingDeletion(null);setMessage('');}}
        onSubmit={e=>{e.preventDefault();if(validEntry(current)&&!repeated)setReview(current);}}>
        <div className="field">
          <label htmlFor="report-amount">Amount in rupees</label>
          <input id="report-amount" value={amount} inputMode="decimal" maxLength={9} placeholder="0.00"
            onChange={e=>setAmount(e.target.value)} autoComplete="off"/>
        </div>
        <div className="field"><label htmlFor="report-day">Entry date</label>
          <input id="report-day" value={day} type="date" max={today()} min="1900-01-01" onChange={e=>setDay(e.target.value)}/>
        </div>
        <div className="field"><label htmlFor="report-cat">Category</label>
          <select id="report-cat" value={category} onChange={e=>setCategory(e.target.value as Category)}>
            {categories.map(c=><option key={c}>{c}</option>)}
          </select>
        </div>
        <div className="field"><label htmlFor="report-kind">Entry type</label>
          <select id="report-kind" value={kind} onChange={e=>setKind(e.target.value as Kind)}>
            {kinds.map(k=><option key={k}>{k}</option>)}
          </select>
        </div>
        {amount&&!validEntry(current)&&<p role="status">Check the date and enter a positive amount up to ₹999,999.99 with at most two decimal places.</p>}
        {repeated&&<p role="status">An identical entry exists. Check the original to avoid counting it twice.</p>}
        {entries.length>=200&&editing===null&&<p>200 entry limit. Remove an entry to continue.</p>}
        <div className="button-row">
          <Button type="submit" disabled={!validEntry(current)||repeated||(entries.length>=200&&editing===null)}>Preview entry</Button>
          {editing!==null&&<Button onClick={reset}>Cancel edit</Button>}
        </div>
      </form>
      {review&&<div className="stack">
        <p>{entryText(review)}</p>
        {review.kind!=='Expense'&&review.kind!=='Refund'&&<p>Excluded from spending totals.</p>}
        <div className="button-row">
          <Button kind="primary" onClick={confirmEntry}>{editing===null?'Confirm entry':'Confirm correction'}</Button>
          <Button onClick={()=>setReview(null)}>Cancel preview</Button>
        </div>
      </div>}
      {message&&<p role="status">{message}</p>}
    </Card>
    <Card className="report-summary">
      <h2 className="card-title">Spending preview</h2>
      <p>Only manual entries in this session. Totals are unverified estimates. Identical entries are blocked. Pending, reversed and practice entries do not count.</p>
      <div className="field"><label htmlFor="report-from">From (optional)</label>
        <input type="date" id="report-from" value={from} onChange={e=>setFrom(e.target.value)}/>
      </div>
      <div className="field"><label htmlFor="report-to">Through (optional)</label>
        <input type="date" id="report-to" value={to} onChange={e=>setTo(e.target.value)}/>
      </div>
      {!balance?<p>Check the selected date range.</p>:<>
        <strong>{balance.count} counted · {balance.excluded+balance.duplicates} excluded · {balance.outside} outside range</strong>
        {balance.count>0&&<>
          <p>Entries from {balance.first} through {balance.last}.</p>
          <p>Expenses {money(balance.expenses)} · Refunds {money(balance.refunds)}</p>
          <h3>Net spending {money(balance.net)}</h3>
          <ul>{[...balance.byCategory].map(([name,total])=><li key={name}>{name} · {money(total)}</li>)}</ul>
        </>}
      </>}
    </Card>
    {!!entries.length&&<Card>
      <h2 className="card-title">All manual entries ({entries.length})</h2>
      {entries.map((e,i)=><div className="stack" key={i}>
        <p>{entryText(e)}</p>
        {editingDeletion===i?<div className="button-row">
          <Button kind="danger" onClick={()=>remove(i)}>Confirm deletion</Button>
          <Button onClick={()=>setEditingDeletion(null)}>Keep entry</Button>
        </div>:<div className="button-row">
          <Button label={'Edit '+entryText(e)} onClick={()=>edit(i)}>Edit</Button>
          <Button label={'Delete '+entryText(e)} onClick={()=>{setReview(null);setEditingDeletion(i);}}>Delete</Button>
        </div>}
      </div>)}
      <Button kind="danger" onClick={()=>{
        if(window.confirm('Delete all manual entries in this session?')){setEntries([]);setFrom('');setTo('');reset();}
      }}>Delete all manual entries</Button>
    </Card>}
  </div>;
}

export default function Reports(){
  const [repairs,setRepairs]=useState(false);
  const [expenses,setExpenses]=useState(false);
  const close=()=>{setRepairs(false);setExpenses(false);};
  useEffect(()=>onStopAll(close),[]);
  useVoiceActions('Reports',[{say:['close summaries','clear previews'],run:close}]);
  return <Screen title="Reports" subtitle="Private previews on this device" tone="neutral">
    <Card>
      <h2 className="card-title">Accessibility repairs</h2>
      <Toggle label="Use local reports for a repair preview" checked={repairs} onChange={setRepairs}
        hint="Use recent route reports for this preview only. No journeys, contacts, photos or external sharing."/>
    </Card>
    {repairs&&<Repairs/>}
    <Card>
      <h2 className="card-title">Manual spending</h2>
      <Toggle label="Start a private spending session" checked={expenses} onChange={setExpenses}
        hint="No access to bank accounts, apps or messages. Turning this off, leaving, hiding the app or Stop all clears every manual entry."/>
    </Card>
    {expenses&&<Spending/>}
    {(expenses||repairs)&&<Button onClick={close}>Close previews and clear entries</Button>}
  </Screen>;
}
