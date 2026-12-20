import { imageEmbedder } from '../../core/models';
import { isRehearsal, onRehearsalChange } from '../../core/rehearsal';

export const labels=['keys','wallet','glasses','bag','book','bottle','remote','umbrella'] as const;
export type Item=typeof labels[number];
export type Examples=Partial<Record<Item,number[][]>>;
let practiceItems:Examples={};
onRehearsalChange(()=>{if(!isRehearsal())practiceItems={};});
const key='riri.personal.items.v1';
const valid=(a:number[])=>Array.isArray(a)&&a.length===1024&&a.every(Number.isFinite);
export function itemName(text:string):Item|undefined {
  const name=text.toLowerCase().trim().replace(/^(?:my|the|this|a|an)\s+/,'').replace(/\s+(?:please|examples)$/,'');
  return labels.find(s=>s===name);
}
export function loadItems():Examples {
  if(isRehearsal())return {...practiceItems};
  const result:Examples={};
  try{
    const raw=JSON.parse(localStorage.getItem(key)||'{}');
    for(const label of labels){
      const views=raw[label];
      if(Array.isArray(views)&&views.length===3&&views.every(valid))result[label]=views;
    }
  }catch{/* Empty library on new or unavailable storage. */}
  return result;
}
export function writeItems(items:Examples) {
  if(isRehearsal()){practiceItems={...items};return true;}
  try{
    if(Object.keys(items).length)localStorage.setItem(key,JSON.stringify(items));
    else localStorage.removeItem(key);
    return true;
  }catch{return false;}
}
export function similarity(a:number[],b:number[]){
  if(!valid(a)||!valid(b))return 0;
  let ab=0,aa=0,bb=0;
  for(let i=0;i<a.length;i++){ab+=a[i]*b[i];aa+=a[i]*a[i];bb+=b[i]*b[i];}
  return ab/Math.sqrt(aa*bb)||0;
}

// Require evidence from two reference views. Similarity is not a probability.
export function closest(v:number[],items:Examples):Item|undefined{
  const results=labels.flatMap(label=>{
    const views=items[label];
    if(!views||views.length!==3)return [];
    const [best,next]=views.map(x=>similarity(v,x)).sort((a,b)=>b-a);
    return [{label,score:(best+next)/2,next}];
  }).sort((a,b)=>b.score-a.score);
  const hit=results[0];
  if(!hit||hit.next<.70||hit.score<.81||hit.score-(results[1]?.score??0)<.08)return;
  return hit.label;
}

export class MatchGate{
  private seen?:Item;
  private time=-Infinity;
  reset(){this.seen=undefined;this.time=-Infinity;}
  update(label:Item|undefined,now:number){
    const hit=label&&label===this.seen&&now-this.time>=500&&now-this.time<=3500;
    this.seen=label;this.time=now;
    return hit?label:undefined;
  }
}

export async function centerFeatures(video:HTMLVideoElement,active:()=>boolean) {
  const embedder=await imageEmbedder();
  if(!active()||!video.videoWidth||video.readyState<2)return;
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=224;
  const ctx=canvas.getContext('2d',{willReadFrequently:true})!;
  const size=.68*Math.min(video.videoWidth,video.videoHeight);
  try{
    ctx.drawImage(video,(video.videoWidth-size)/2,(video.videoHeight-size)/2,size,size,0,0,224,224);
    const pixels=ctx.getImageData(0,0,224,224).data;
    let total=0,squared=0,count=0;
    for(let i=0;i<pixels.length;i+=32){
      const light=(pixels[i]+pixels[i+1]+pixels[i+2])/3;
      total+=light;squared+=light*light;count++;
    }
    if(squared/count-(total/count)**2<140)return;
    const features=embedder.embed(canvas).embeddings[0]?.floatEmbedding;
    if(features&&valid(features))return Array.from(features,x=>Math.round(x*1e5)/1e5);
  }finally{ctx.clearRect(0,0,224,224);canvas.width=0;}
}
