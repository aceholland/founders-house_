import {asset} from '../../core/models';
import type {Answer} from './span';
export function extract(text:string,question:string,signal:AbortSignal):Promise<Answer|null>{
  return new Promise((resolve,reject)=>{
    if(signal.aborted){reject(new DOMException('Cancelled','AbortError'));return;}
    const worker=new Worker(new URL('./qa.worker.ts',import.meta.url),{type:'module'});
    const finish=()=>{worker.terminate();clearTimeout(timeout);signal.removeEventListener('abort',abort);};
    const abort=()=>{finish();reject(new DOMException('Cancelled','AbortError'));};
    const fail=()=>{finish();reject(new Error('Offline English model unavailable.'));};
    const timeout=setTimeout(fail,45000);
    worker.onerror=fail;
    worker.onmessage=({data})=>{if(data.error){fail();return;}finish();resolve(data.answer);};
    signal.addEventListener('abort',abort,{once:true});
    worker.postMessage({text:text.slice(0,16000),question:question.slice(0,320),wasm:asset('ort/'),models:asset('models/')});
  });
}
