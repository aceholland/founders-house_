import { studyPassages,studyTerms } from '../read/study';
export type Answer={text:string;quote:string;passage:number;model:boolean};
type Token={id:number;start:number;end:number};
export function pieces(text:string,vocab:Map<string,number>,limit=320):Token[]{
  const result:Token[]=[];
  for(const match of text.matchAll(/[\p{L}\p{M}\p{N}]+|[^\p{Z}\p{C}\s]/gu)){
    const start=match.index!,word=match[0],parts:Token[]=[];
    let i=0;
    while(i<word.length && word.length<=100){
      let j=word.length, id:number|undefined;
      for(;j>i;j--){id=vocab.get((i?'##':'')+word.slice(i,j));if(id!==undefined)break;}
      if(id===undefined)break;
      parts.push({id,start:start+i,end:start+j});i=j;
    }
    if(i===word.length)result.push(...parts);
    else result.push({id:100,start,end:start+word.length});
    if(result.length>=limit)break;
  }
  return result.slice(0,limit);
}

// Rank passages without ever sending the source to an external provider.
export function selectContext(text:string,question:string){
  const terms=studyTerms(question);
  const lines=studyPassages(text).flatMap((value,i)=>{
    const chunks=value.match(/.{1,600}(?:\s|$)|.{1,600}/gu)??[];
    return chunks.map(line=>{
      const words=studyTerms(line);
      return {quote:line.trim(),passage:i+1,score:[...terms].filter(t=>words.has(t)).length};
    });
  });
  const ranked=lines.map((p,i)=>({...p,i})).sort((a,b)=>b.score-a.score);
  if(!terms.size||!ranked[0]?.score||ranked[0].score/terms.size<.25)return [];
  const index=ranked[0].i;
  const chosen=Array.from(new Set([index,ranked[1]?.i,index-1,index+1])).filter(i=>!!lines[i]);
  let total=0;
  return chosen.filter(i=>{if(total+lines[i].quote.length>1200)return false;total+=lines[i].quote.length;return true;})
    .sort((a,b)=>a-b).map(i=>lines[i]);
}

export function encode(text:string,question:string,vocab:Map<string,number>){
  const selected=selectContext(text,question);
  let context='';
  const regions=selected.map(p=>{
    const start=context.length;
    context+=p.quote+'\n';
    return {...p,start,end:context.length-1};
  });
  const query=pieces(question,vocab,56),doc=pieces(context,vocab,300);
  const offset=query.length+2;
  const ids=[101,...query.map(t=>t.id),102,...doc.map(t=>t.id),102];
  return {context,regions,doc,ids,offset};
}

export function decode(input:ReturnType<typeof encode>,start:Float32Array,end:Float32Array):Answer|null{
  const {offset,doc,context,regions,ids}=input;
  if(start.length!==ids.length||end.length!==ids.length)return null;
  let best=-Infinity,answer:Answer|null=null;
  for(let i=0;i<doc.length;i++){
    const region=regions.find(r=>r.start<=doc[i].start&&r.end>doc[i].start);
    if(!region||!region.score)continue;
    for(let j=i;j<Math.min(i+30,doc.length)&&doc[j].end<=region.end;j++){
      const score=start[offset+i]+end[offset+j];
      if(!Number.isFinite(score)||score<=best)continue;
      const text=context.slice(doc[i].start,doc[j].end).trim();
      if(!/[\p{L}\p{N}]/u.test(text))continue;
      best=score;answer={text,quote:region.quote,passage:region.passage,model:true};
    }
  }
  return answer;
}
