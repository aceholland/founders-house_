import {describe,expect,it,vi,afterEach} from 'vitest';
import {
  detectorSize,recognitionSize,detectLines,decodeCtc,scaleBox,isolatedLine,lineWords,inputTensor,dictionary,MAX_LINES
} from '../src/modules/read/paddle';
import {studyOutline,studyAnswer,studyPassages} from '../src/modules/read/study';
import {privateReading,applyCorrections,safeFix,linesOf,textWords,speechLanguage} from '../src/modules/read/reading';
import {recognize} from '../src/core/ocr';

afterEach(()=>{ vi.unstubAllGlobals(); });
describe('Guide PP-OCRv5 parity',()=>{
  it('sizes mobile detector and pads recognizer inputs',()=>{
    expect(detectorSize(1000,500)).toEqual({width:1024,height:512});
    expect(detectorSize(1,10000)).toEqual({width:128,height:1024});
    expect(recognitionSize(100,50)).toEqual({width:320,height:48,contentWidth:96});
    expect(recognitionSize(400,48).width).toBe(416);
    expect(recognitionSize(4000,48).width).toBe(1600);
    expect(()=>recognitionSize(0,48)).toThrow();
  });
  it('respects CHW BGR channels, compositing and right padding',()=>{
    const tensor=inputTensor({width:2,height:1,rgba:new Uint8ClampedArray([255,0,0,255,0,0,0,0])},
      {left:0,top:0,right:2,bottom:1,confidence:1});
    const plane=48*320;
    expect(tensor.data[0]).toBe(-1);
    expect(tensor.data[2*plane]).toBe(1);
    expect(tensor.data[95]).toBe(1);
    expect(tensor.data[96]).toBe(0);
  });
  it('decodes Unicode CTC repeats separated by blanks and keeps literal spaces',()=>{
    const vocab=dictionary('a\nकि\n \n',4);
    const seq=[1,1,0,1,3,3,2,2,0];
    const p=new Float32Array(seq.length*4).fill(.02);
    seq.forEach((v,i)=>p[i*4+v]=.94);
    const value=decodeCtc(p,seq.length,vocab);
    expect(value.text).toBe('aa कि');
    expect(value.confidence).toBeCloseTo(.94);
    const words=lineWords(value,{left:0,right:320,top:0,bottom:48,confidence:.8},5);
    expect(words.map(w=>w.text)).toEqual(['aa','कि']);
    expect(words[0].confidence).toBeCloseTo(80);
    expect(words[0].x1).toBeLessThanOrEqual(words[1].x0);
    expect(decodeCtc(new Float32Array([1,0,.9,.1]),2,['a']).text).toBe('');
    expect(()=>dictionary('a\nb\n',3)).toThrow();
    expect(()=>decodeCtc(new Float32Array([1,0,1]),1,['a'])).toThrow();
  });
  it('groups nearby regions in reading order and discards weak detections',()=>{
    const width=80,height=50;
    const p=new Float32Array(width*height);
    const paint=(x0:number,y0:number,x1:number,y1:number,v:number)=>{
      for(let y=y0;y<y1;y++)p.fill(v,y*width+x0,y*width+x1);
    };
    paint(5,5,20,11,.9);paint(23,5,34,11,.8);paint(55,5,65,11,.9);paint(3,25,21,32,.9);paint(40,30,50,36,.4);
    const {boxes,limited}=detectLines(p,width,height);
    expect(boxes.length).toBe(3);
    expect(limited).toBe(false);
    expect(boxes[0].right).toBeGreaterThan(34);
    expect(boxes[0].confidence).toBeCloseTo(.8);
    expect(boxes[1].left).toBeGreaterThan(boxes[0].right);
    expect(boxes[2].top).toBeGreaterThan(boxes[0].bottom);
    expect(scaleBox(boxes[0],{width,height},{width:160,height:100}).left).toBe(boxes[0].left*2);
  });
  it('limits complex pages and rejects out-of-range shapes',()=>{
    const p=new Float32Array(512*512);
    for(let i=0;i<6;i++)for(let j=0;j<10;j++)for(let y=0;y<4;y++){
      const start=(10+i*30+y)*512+10+j*30;
      p.fill(.95,start,start+4);
    }
    const result=detectLines(p,512,512);
    expect(result.boxes).toHaveLength(MAX_LINES);
    expect(result.limited).toBe(true);
    expect(()=>detectLines(p,4096,4096)).toThrow();
  });
  it('trims excessive white space only when there is plausible ink',()=>{
    const rgba=new Uint8ClampedArray(100*30*4).fill(255);
    const image={width:100,height:30,rgba};
    expect(isolatedLine(image).right).toBe(100);
    for(let y=10;y<20;y++)for(let x=6;x<40;x++)rgba.fill(0,4*(100*y+x),4*(100*y+x)+3);
    expect(isolatedLine(image)).toMatchObject({left:4,right:42,top:8,bottom:22});
  });
  it('terminates the recognition worker on cancellation',async()=>{
    const controller=new AbortController();
    const terminate=vi.fn();
    vi.stubGlobal('location',{href:'https://localhost/'});
    vi.stubGlobal('Worker',class { postMessage(){} terminate=terminate; });
    const canvas={width:1,height:1,getContext:()=>({getImageData:()=>({data:new Uint8ClampedArray(4)})})} as unknown as HTMLCanvasElement;
    const task=recognize(canvas,'eng',{engine:'handwriting',signal:controller.signal});
    controller.abort();
    await expect(task).rejects.toMatchObject({name:'AbortError'});
    expect(terminate).toHaveBeenCalledOnce();
  });
});
describe('Studying and correcting readings',()=>{
  const doc='Mercury is the nearest planet to the Sun.\nVenus is the hottest planet.\nVenus is the hottest planet.\nWater freezes at 0 degrees.\nWater boils at 100 degrees.';
  it('quotes matching passages with source numbers and declines unrelated queries',()=>{
    expect(studyAnswer(doc,'Which planet is hottest?')).toContain('Passage 2. Venus is the hottest planet.');
    expect(studyAnswer(doc,'When does water freeze?')).toContain('Water freezes at 0 degrees.');
    expect(studyAnswer(doc,'What is a helicopter?')).toContain('No matching');
    expect(studyAnswer('मेरी किताब मेज पर है।','किताब कहाँ है?')).toContain('Passage 1.');
    expect(studyAnswer('','water')).toContain('enter text');
  });
  it('chooses up to three distinct sentences in source order',()=>{
    const outline=studyOutline(doc);
    expect(outline).toHaveLength(3);
    const nums=outline.map(s=>Number(s.match(/\d+/)?.[0]));
    expect(nums).toEqual([...nums].sort());
    expect(studyOutline('Mercury is a planet.\nMercury is a planet.')).toHaveLength(1);
    expect(studyPassages('Word.\n'.repeat(200))).toHaveLength(150);
    expect(studyPassages('Water boils at 100.0 degrees.')).toHaveLength(1);
  });
  it('preserves model confidence and skips sensitive substitutions',()=>{
    const words=textWords('SolaR System\nNext line');
    words[0].confidence=33;
    const fixed=applyCorrections(words,{SolaR:'Solar'});
    expect(fixed[0]).toMatchObject({text:'Solar',confidence:33,corrected:true});
    expect(linesOf(fixed)).toEqual(['Solar System','Next line']);
    expect(safeFix('1234','4321')).toBe(false);
    expect(safeFix('word','bank account')).toBe(false);
    expect(privateReading('OTP 131313')).toBe(true);
    expect(privateReading('Solar System')).toBe(false);
  });
  it('selects speech language by script for English, Hindi, Tamil and Telugu',()=>{
    expect(speechLanguage('eng+hin','English नमस्ते')).toBe('hi-IN');
    expect(speechLanguage('eng+hin','English')).toBe('en-IN');
    expect(speechLanguage('tam')).toBe('ta-IN');
    expect(speechLanguage('tel')).toBe('te-IN');
  });
});
