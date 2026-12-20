import type { OcrResult } from '../../core/ocr';
import { privatePrompt } from '../kiosk/kiosk';
import { isSensitiveMemory } from '../scene/memory';
import { describeObservation, nameOf, OBSTACLE_WEIGHT, type Observation } from '../guide/estimate';

export function safePrint(r: OcrResult, requested: boolean) {
  if (privatePrompt(r.text) || isSensitiveMemory(r.text) || /\b(?:[0-9][ -]?){12,19}\b/.test(r.text))
    return { kind: 'private', text: 'Private text detected. Move away from this screen.' } as const;
  const useful = r.words.filter(w=>w.confidence>=65 && /[\p{L}\p{N}]/u.test(w.text));
  if (!r.text || r.confidence < (requested ? 40 : 74) || (!requested && (useful.length<2 || useful.length < 0.65 * r.words.length)))
    return {kind:'unclear',text:'No clear text. Move closer and hold still.'} as const;
  return {kind:'read', text:r.text.replace(/\s+/g,' ').trim().slice(0,1200)} as const;
}

// Compare a small luma image with a fixed reference, so even a slow pan resets dwell.
export class SteadyView {
  private anchor?: Uint8Array;
  private since = 0;
  private checked = -Infinity;
  private lastCue = '';
  private saidAt = -Infinity;
  revision = 0;
  interrupt() {
    if (this.anchor) this.revision++;
    this.anchor=undefined;
    this.checked=-Infinity;
  }
  update(pixels: Uint8ClampedArray, now: number) {
    const frame=new Uint8Array(pixels.length/4);
    let delta=0, changed=0, texture=0;
    for (let i=0;i<frame.length;i++) {
      const p=i*4;
      frame[i]=(pixels[p]+pixels[p+1]*2+pixels[p+2])/4;
      const d=Math.abs(frame[i]-(this.anchor?.[i]??0));
      delta+=d;
      if (d>26) changed++;
      if (i && Math.abs(frame[i]-frame[i-1])>28) texture++;
    }
    if (!this.anchor || changed>frame.length*.09 || delta/frame.length>10) {
      this.anchor=frame;
      this.since=now;
      this.checked=-Infinity;
      this.revision++;
    }
    const steady=now-this.since>=1800;
    return {steady, textured:texture>=5, ready:steady && now-this.checked>=7000, revision:this.revision};
  }
  mark(now:number){ this.checked=now; }
  fresh(text:string,now:number) {
    const key=text.toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
    if (!key || (this.lastCue===key && now-this.saidAt<60000)) return false;
    this.lastCue=key; this.saidAt=now; return true;
  }
}

/** Only new, stable context gets automatic narration. The hazard channel
 * already owns obstacle changes. Manual Describe still includes all labels. */
export class SceneNarration {
  private recent=new Map<string,number>();
  next(stable:Observation[],now:number):Observation[] {
    const changes=stable.filter(o=>{
      if (o.score<.58 || (o.metres!==null && o.metres>4)) return false;
      if (OBSTACLE_WEIGHT[o.label]!==undefined) return false;
      return now-(this.recent.get(o.label)??-Infinity)>25000;
    });
    // Direction jitter, detector ordering and momentary loss cannot create a new scene.
    for (const o of stable) this.recent.set(o.label,now);
    return changes.slice(0,2);
  }
}

/** Short, read-only follow-ups. Never treat a remembered personal item
 * or a lost track as a current sighting. No image or identity is retained. */
export class SceneQuestions {
  private current:Observation[]=[];
  private at=-Infinity;
  private basis='camera';
  update(stable:Observation[],basis:string,now:number){
    this.current=stable;
    this.at=now;
    this.basis=basis;
  }
  answer(query:string,now:number,clock=false):string|null {
    const text=query.toLowerCase().replace(/[?.!]/g,'').replace(/’/g,"'").replace(/\s+/g,' ').trim()
      .replace(/^what's /,'what is ').replace(/^where's /,'where is ');
    const approach=/^(?:what is (?:approaching(?: me)?|getting (?:closer|nearer)|coming(?: closer)?|(?:moving|coming) towards? me)|क्या पास आ रहा है)$/.test(text);
    const away=/^(?:what is (?:moving away|getting (?:farther|further)(?: away)?)|क्या दूर जा रहा है)$/.test(text);
    const motion=text.match(/^(?:is|are) (?:the |a |an |that |this )?(.+?) (?:approaching(?: me)?|getting (?:closer|nearer|further away|farther away)|(?:moving|coming) (?:closer|towards? me|away))$/);
    const target=text.replace(/^(?:(?:where (?:is|are)|locate|show me) )?(?:the |a |an )?/,'');
    if(!approach && !target)return null;
    const movement=approach||away||!!motion;
    if(now<this.at || now-this.at>1200)return movement?'I need a fresh, steady camera view.':null;
    const label=(motion?.[1]??target).replace(/^people$/,'person');
    const matches=this.current.filter(o=>approach?o.closing:away?o.receding:
      [o.label,nameOf(o.label)].some(name=>label===name||label===name+'s'||label===name+'es'));
    // Do not confuse detection order with the nearest or closing object.
    // Identify which of several candidates the answer is about.
    const match=matches.sort((a,b)=>Number(!!b.closing)-Number(!!a.closing)||(a.metres??99)-(b.metres??99))[0];
    if(!match)return movement?'I cannot confirm movement. Keep checking with your mobility aid.':null;
    return (this.basis==='travel'?'Relative to travel. ':'Camera view. ')+
      (matches.length>1?'Among '+matches.length+' matches, ':'')+describeObservation(match,clock)+
      (match.closing?', possibly approaching.':match.receding?', distance appears to be increasing.':motion?'. I cannot confirm movement.':'.');
  }
}
