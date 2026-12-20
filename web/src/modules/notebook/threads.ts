import { privateReading } from '../read/reading';
import { studyTerms } from '../read/study';

export interface Turn { question:string; answer:string; passage:string }
export interface Thread { id:string;title:string;source:string;turns:Turn[];updated:number;until:number }
const key='riri.study.threads.v1';
export const sample='Maya studies physics in Chennai. Her brother studies music in Delhi.';
export const sampleQuestion='Where does Maya study physics?';
export function restricted(text:string) {
  return privateReading(text)||/\b(?:banking|credit card|upi|aadhaar|passport number|account number|one time password)\b|₹/i.test(text);
}
const valid=(s:unknown,limit:number):s is string=>typeof s==='string'&&s.length<=limit&&!restricted(s);
// As in Guide's SqliteAssistantHistory, keep at most 32 messages per conversation.
export function safeThreads(raw:unknown,now=Date.now()):Thread[]{
  if(!Array.isArray(raw))return [];
  const threads:Thread[]=[];
  for(const item of raw){
    if(!item||typeof item.id!=='string'||!/^[a-zA-Z0-9-]{1,80}$/.test(item.id)||!valid(item.title,60)||!valid(item.source,16000)||!Array.isArray(item.turns)
        ||!Number.isFinite(item.until)||!Number.isFinite(item.updated)||item.until<=now||item.until<=item.updated
        ||item.until-item.updated>30*86400000||item.until-now>30*86400000)continue;
    if(!item.turns.every((t:Turn)=>t&&valid(t.question,320)&&valid(t.answer,1600)&&valid(t.passage,1600)))continue;
    if(!threads.some(t=>t.id===item.id))threads.push({id:item.id,title:item.title,source:item.source,updated:item.updated,until:item.until,
      turns:item.turns.slice(-16).map((t:Turn)=>({question:t.question,answer:t.answer,passage:t.passage}))});
  }
  return threads.sort((a,b)=>b.updated-a.updated).slice(0,12);
}
export function saveThreads(rows:Thread[]){
  try{
    const valid=safeThreads(rows);
    if(valid.length)localStorage.setItem(key,JSON.stringify(valid));else localStorage.removeItem(key);
    return valid;
  }catch{return null;}
}
export function loadThreads(){
  try{
    const rows=safeThreads(JSON.parse(localStorage.getItem(key)??'[]'));
    saveThreads(rows);return rows;
  }catch{return [];}
}
export function followUp(question:string,previous?:Turn){
  const refers=/\b(it|she|he|they|her|his|their|them|that|this|there)\b/i.test(question);
  const short=studyTerms(question).size<2;
  return previous&&(refers||short)&&previous.passage?previous.passage:'';
}
