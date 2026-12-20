import { navigate } from '../../core/nav';
import { onStopAll } from '../../core/feedback';
import { privateReading } from '../read/reading';
let source='';
let timer:number|undefined;
export function takeSource(){
  const value=source;source='';clearTimeout(timer);
  return value;
}
onStopAll(takeSource);
export function openNotebook(text:string){
  takeSource();
  if(!privateReading(text))source=text.slice(0,16000);
  timer=window.setTimeout(takeSource,20000);
  navigate('/notebook');
}
