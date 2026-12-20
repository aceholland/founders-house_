import * as ort from 'onnxruntime-web/wasm';
import {decode, encode} from './span';

self.onmessage=async({data})=>{
  let session:ort.InferenceSession|undefined;
  try{
    ort.env.wasm.numThreads=1;
    ort.env.wasm.wasmPaths=data.wasm;
    ort.env.logLevel='error';
    const vocabFile=await fetch(data.models+'distilbert-vocab.txt',{credentials:'omit'});
    if(!vocabFile.ok)throw new Error();
    const vocab=new Map((await vocabFile.text()).split(/\r?\n/).map((s,i)=>[s,i]));
    if(vocab.get('[CLS]')!==101||vocab.get('[SEP]')!==102)throw new Error();
    const input=encode(data.text,data.question,vocab);
    if(!input.regions.length){self.postMessage({answer:null});return;}
    const model=await fetch(data.models+'distilbert-squad.onnx',{credentials:'omit'});
    if(!model.ok)throw new Error();
    session=await ort.InferenceSession.create(new Uint8Array(await model.arrayBuffer()),{
      executionProviders:['wasm'],enableMemPattern:false,logSeverityLevel:3
    });
    const ids=BigInt64Array.from(input.ids,BigInt),mask=new BigInt64Array(ids.length).fill(BigInt(1));
    const shape=[1,ids.length];
    const outputs=await session.run({input_ids:new ort.Tensor('int64',ids,shape),attention_mask:new ort.Tensor('int64',mask,shape)});
    const result=decode(input,outputs.start_logits.data as Float32Array,outputs.end_logits.data as Float32Array);
    ids.fill(BigInt(0));mask.fill(BigInt(0));
    for(const o of Object.values(outputs))o.dispose();
    self.postMessage({answer:result});
  }catch{self.postMessage({error:true});}
  finally{await session?.release();}
};
