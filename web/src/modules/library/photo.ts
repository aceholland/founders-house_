import { imageEmbedder, objectDetector, videoTs } from '../../core/models';
import { imageFileToCanvas, recognize, type OcrLang } from '../../core/ocr';
import { closest, loadItems } from '../see/items';
import { nameOf } from '../guide/estimate';
import { article, type Part } from './article';

export type Spot={label:string;x:number;y:number;score:number};
export function describePhoto(width:number,height:number,spots:Spot[]) {
  const shape=width===height?'Square':width>height?'Landscape':'Portrait';
  const items=spots.filter(s=>Number.isFinite(s.score)&&s.score>=.45&&s.x>=0&&s.x<=1&&s.y>=0&&s.y<=1)
    .sort((a,b)=>b.score-a.score).slice(0,8);
  const positions=items.map(s=>{
    const x=s.x<.35?'left':s.x>.65?'right':'centre';
    const y=s.y<.35?'upper':s.y>.65?'lower':'middle';
    return s.label+' at the '+y+' '+x;
  });
  return shape+' photo. '+(positions.length?'Possible objects include '+positions.join(', ')+'.':'No confident object detections.');
}

export async function loadPhoto(file:File) {
  if (file.size>16*1024*1024) throw new Error('Photo too large.');
  const h=new Uint8Array(await file.slice(0,12).arrayBuffer());
  const sig=String.fromCharCode(...h);
  const mime=h[0]===0xff&&h[1]===0xd8&&h[2]===0xff?'image/jpeg':
    sig.startsWith('\x89PNG\r\n\x1a\n')?'image/png':
    sig.startsWith('RIFF')&&sig.endsWith('WEBP')?'image/webp':'';
  if(!mime)throw new Error('Unsupported photo.');
  const image=await imageFileToCanvas(new File([file],'selected',{type:mime}),1800);
  if(!image.width||!image.height)throw new Error('Invalid photo.');
  return image;
}

export async function inspectPhoto(image:HTMLCanvasElement,lang:OcrLang,handwriting:boolean,signal:AbortSignal) {
  const {width,height}=image;
  const parts:Part[]=[];
  try {
    const detector=await objectDetector();
    if(signal.aborted)throw new Error();
    const spots=detector.detectForVideo(image,videoTs()).detections.flatMap(d=>{
      const b=d.boundingBox,c=d.categories[0];
      return b&&c?[{label:nameOf(c.categoryName),score:c.score,x:(b.originX+b.width/2)/width,y:(b.originY+b.height/2)/height}]:[];
    });
    parts.push({kind:'photo',text:describePhoto(width,height,spots)});
  } catch {
    parts.push({kind:'photo',text:'Object recognition unavailable for this photo.'});
  }
  if(signal.aborted)throw new Error();
  try {
    const r=await recognize(image,lang,{engine:handwriting?'handwriting':'print',signal});
    parts.push({kind:'heading',text:r.text?'Detected text. Model confidence '+Math.round(r.confidence)+'%. Check for errors.':'No readable text detected.'});
    for(const line of r.text.split('\n'))parts.push({kind:'text',text:line});
    if(r.note)parts.push({kind:'text',text:r.note});
  } catch {
    parts.push({kind:'text',text:'Text recognition unavailable for this photo.'});
  }
  if(signal.aborted)throw new Error();
  return article(parts);
}

export async function comparePhoto(image:HTMLCanvasElement,active:()=>boolean) {
  const examples=loadItems();
  if(!Object.keys(examples).length)return 'Teach an item in See first.';
  const model=await imageEmbedder();
  if(!active())return '';
  const crop=document.createElement('canvas');
  crop.width=crop.height=224;
  let vector:number[]|undefined;
  try {
    const size=.68*Math.min(image.width,image.height);
    const ctx=crop.getContext('2d')!;
    ctx.drawImage(image,(image.width-size)/2,(image.height-size)/2,size,size,0,0,224,224);
    const pixels=ctx.getImageData(0,0,224,224).data;
    let total=0,sq=0,count=0;
    for(let i=0;i<pixels.length;i+=32){
      const v=.3*pixels[i]+.6*pixels[i+1]+.1*pixels[i+2];
      total+=v;sq+=v*v;count++;
    }
    if(sq/count-(total/count)**2<140)return 'Too little detail in the centre for a comparison.';
    vector=model.embed(crop).embeddings[0]?.floatEmbedding;
    const match=vector&&closest(vector,examples);
    return match?'Possible match for your '+match+'. Check the item yourself.':'No clear match with your saved examples.';
  } finally { vector?.fill(0); crop.width=0; }
}
