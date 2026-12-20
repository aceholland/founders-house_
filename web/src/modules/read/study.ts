// Extractive study tools adapted from Guide's ReadingCompanion.kt. Every answer
// quotes and numbers source sentences. No generated explanations or remote calls.
export const MAX_READING = 16000;
const MAX_PASSAGES = 150;
const ignored = new Set(('a an the is are am was were do does did will can could would i my to for with of in at on from by and ' +
  'what how who whom when where which why tell me about this that it its these those please explain find passage ' +
  'क्या कब कहाँ कहां कौन कैसे क्यों है हैं था थे को में पर के की का और से एक').split(' '));
const meaningful = /[\p{L}\p{N}]/u;

export function studyTerms(text: string) {
  return new Set((text.normalize('NFC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [])
    .filter(word=>!ignored.has(word)).map(word=>word.length>4 && /^[a-z]+[^sui]s$/.test(word)?word.slice(0,-1):word));
}
export function studyPassages(text: string) {
  const lines: string[] = [];
  // Preserve line breaks and decimal numbers. Older WebViews lack Segmenter.
  const Segmenter = (Intl as unknown as {Segmenter?: new (lang:string,opts:{granularity:'sentence'}) =>
    {segment(text:string): Iterable<{segment:string}>}}).Segmenter;
  const segmenter = Segmenter ? new Segmenter('en',{granularity:'sentence'}) : undefined;
  for (const line of text.slice(0,MAX_READING).split(/\r?\n/)) {
    const parts = segmenter ? Array.from(segmenter.segment(line),part=>part.segment) : line.split(/(?<=[.?!।])\s+/u);
    for (const part of parts) {
      const clean = part.trim();
      if (clean && meaningful.test(clean)) lines.push(clean);
      if (lines.length >= MAX_PASSAGES) return lines;
    }
  }
  return lines;
}

function index(text: string) {
  const frequency = new Map<string,number>();
  const passages = studyPassages(text).map((sentence,i)=>{
    const terms = studyTerms(sentence);
    terms.forEach(t=>frequency.set(t,(frequency.get(t)??0)+1));
    return {n:i+1,terms,quote:'Passage '+(i+1)+'. '+sentence};
  });
  return {frequency,passages};
}

export function studyOutline(text: string): string[] {
  const {frequency,passages} = index(text);
  const ranked = passages.map(p=>({...p, score:Array.from(p.terms).reduce((s,t)=>s+Math.log1p(frequency.get(t)??0),0)
    / Math.sqrt(Math.max(1,p.terms.size))})).sort((a,b)=>b.score-a.score);
  const keep: typeof ranked = [];
  for (const p of ranked) {
    if (keep.some(k=>{
      const overlap = [...p.terms].filter(t=>k.terms.has(t)).length;
      return overlap / Math.max(1,p.terms.size+k.terms.size-overlap) > .72;
    })) continue;
    keep.push(p);
    if (keep.length === 3) break;
  }
  return keep.sort((a,b)=>a.n-b.n).map(p=>p.quote);
}

export function studyAnswer(text: string, question: string): string {
  const terms = [...studyTerms(question.slice(0,500))];
  if (!terms.length) return 'Ask a question with a name or topic from the reading.';
  const {frequency,passages} = index(text);
  if (!passages.length) return 'Read or enter text first.';
  const weights = terms.map(t=>1+Math.log((1+passages.length)/(1+(frequency.get(t)??0))));
  const total = weights.reduce((s,v)=>s+v,0);
  const matches = passages.map(p=>({
    quote:p.quote,
    score:terms.reduce((s,t,i)=>s+(p.terms.has(t)?weights[i]:0),0)/total
  })).filter(m=>m.score>=.30).sort((a,b)=>b.score-a.score);
  return matches.slice(0,2).map(m=>m.quote).join('\n\n') || 'No matching passage found. Try words from the text.';
}
