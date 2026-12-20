import { privateReading } from '../read/reading';
import { MAX_READING } from '../read/study';

export type PartKind = 'heading' | 'text' | 'label' | 'photo';
export type Part = {kind:PartKind; text:string; id?:string};
export type Jump = {name:string; target:string; internal:boolean};
export type Article = {parts:Part[]; links:Jump[]; limited:boolean; sensitive:boolean};
export const MAX_PART = 270;
const clean = (s:string) => s.replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ')
  .replace(/\s+/g,' ').trim();
export const privateText = (s:string) => privateReading(s) ||
  /(?:\p{N}[ .-]*){6,}|\b(?:one time|credentials?|passphrase|private key|access token|authentication|verification|secret)\b|आधार|पासवर्ड|ओटीपी/iu.test(s);

export function linkPreview(name:string, href:string): Jump|undefined {
  name=clean(name).slice(0,140);
  href=href.trim();
  if (!href || href.length>2048 || /[\p{C}\\]/u.test(href)) return;
  try {
    if (href.startsWith('#') && href.length>1) {
      const target=decodeURIComponent(href.slice(1));
      if (!/[\p{C}]/u.test(target)) return {name:name||'Section',target,internal:true};
    }
    if (!/^https?:\/\//i.test(href)) return;
    const url=new URL(href);
    if (url.username || url.password) return;
    // Only show the destination origin. No query tokens, no browser intent.
    return {name:name||url.hostname,target:url.origin,internal:false};
  } catch { return; }
}

export function chunks(text:string):string[] {
  const result:string[]=[];
  let remaining=clean(text);
  while (remaining.length>MAX_PART) {
    const head=remaining.slice(0,MAX_PART);
    let size=Math.max(head.lastIndexOf('. '),head.lastIndexOf('। '))+1;
    if (size<100) size=head.lastIndexOf(' ');
    if (size<60) size=MAX_PART;
    if (/[\ud800-\udbff]/.test(remaining[size-1])) size--;
    result.push(remaining.slice(0,size));
    remaining=remaining.slice(size).trimStart();
  }
  if (remaining) result.push(remaining);
  return result;
}

export function article(lines:Part[],links:Jump[]=[]):Article {
  const parts:Part[]=[];
  let left=MAX_READING, limited=links.length>80;
  for(const line of lines) {
    const text=clean(line.text);
    if(!text) continue;
    if(left<=0 || parts.length>=500){limited=true;break;}
    if(text.length>left)limited=true;
    const values=chunks(text.slice(0,left));
    for (let i=0;i<values.length;i++) {
      if(parts.length>=500){limited=true;break;}
      parts.push({text:values[i],kind:i?'text':line.kind,id:i?undefined:line.id});
    }
    left-=text.length+1;
  }
  if (!parts.length) throw new Error('No readable content.');
  const kept=links.slice(0,80);
  return {parts,links:kept,limited,sensitive:privateText([...parts.map(p=>p.text),...kept.map(l=>l.name)].join(' '))};
}

export function plainArticle(raw:string) {
  const links:Jump[]=[];
  const lines:Part[]=[];
  for(const line of raw.split(/\r?\n/)) {
    if(!line.trim())continue;
    const title=line.match(/^\s*#{1,6}\s+(.+)/);
    const text=(title?.[1]??line).replace(/\[([^\]\n]{1,140})\]\(([^)\s]{1,2048})\)/g,(_,label,url)=>{
      const item=linkPreview(label,url);
      if(item)links.push(item);
      return label;
    });
    for(const rawUrl of text.match(/https?:\/\/[^\s<>]+/ig)??[]) {
      const item=linkPreview('Website',rawUrl.replace(/[.,;!]$/,''));
      if(item)links.push(item);
    }
    const id=title?clean(text).toLowerCase().replace(/\s+/g,'-'):undefined;
    lines.push({text,kind:title?'heading':'text',id});
  }
  return article(lines,links);
}

/** Parse only in a disconnected template. Nothing from the file becomes a
 * live DOM element, script, resource request, form value or navigation URL. */
export function htmlArticle(markup:string) {
  const inert=document.implementation.createHTMLDocument('');
  const template=inert.createElement('template');
  template.innerHTML=markup;
  const fragment=template.content;
  fragment.querySelectorAll('script,style,template,iframe,frame,noscript,object,embed,svg,canvas,video,audio,textarea,select,button[hidden],[hidden],[aria-hidden=true]').forEach(x=>x.remove());
  const root=fragment.querySelector('article')??fragment.querySelector('main')??fragment;
  const links:Jump[]=[],parts:Part[]=[];
  let buffer='',anchor='';
  function flush(kind:PartKind='text') {
    if (!clean(buffer)) return;
    parts.push({text:buffer,kind,id:anchor||undefined});
    buffer=''; anchor='';
  }
  function walk(node:Node,depth:number) {
    if(depth>80) throw new Error('Document nesting too deep.');
    if(node.nodeType===3){buffer+=node.textContent??'';return;}
    const el=node as Element;
    const tag=el.localName??'';
    if(['input','title','base','meta','link'].includes(tag))return;
    const block=/^(?:h[1-6]|p|div|label|legend|button|li|section|header|footer|article|blockquote|pre|tr|dt|dd|figcaption|br)$/.test(tag);
    if(block)flush();
    if(el.id)anchor=el.id;
    if(tag==='a'){
      const item=linkPreview(el.textContent??'',el.getAttribute('href')??'');
      if(item)links.push(item);
    }
    if(tag==='img')buffer+=' '+(el.getAttribute('alt')??'')+' ';
    if(tag==='td'||tag==='th')buffer+=' ';
    node.childNodes.forEach(child=>walk(child,depth+1));
    if(block)flush(/^h[1-6]$/.test(tag)?'heading':/^(label|legend|button)$/.test(tag)?'label':'text');
  }
  walk(root,0);flush();
  return article(parts,links);
}

export function neighbor(parts:Part[],current:number,direction:1|-1,kind?:PartKind) {
  for(let i=current+direction;i>=0&&i<parts.length;i+=direction) {
    if(!kind||parts[i].kind===kind)return i;
  }
  return current;
}
export function findPart(parts:Part[],query:string,current:number) {
  const q=clean(query).toLowerCase();
  if(!q)return -1;
  for(let i=1;i<=parts.length;i++){
    const n=(current+i)%parts.length;
    if(parts[n].text.toLowerCase().includes(q))return n;
  }
  return -1;
}
