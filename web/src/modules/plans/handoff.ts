import {navigate} from '../../core/nav';
import {onStopAll} from '../../core/feedback';
import {privateReading} from '../read/reading';
let source='',timer:number|undefined;
export function takeReading(){const s=source;source='';clearTimeout(timer);return s;}
onStopAll(takeReading);
export function planFromReading(text:string){
  takeReading();
  if(!privateReading(text))source=text.slice(0,1200);
  timer=window.setTimeout(takeReading,20000);
  navigate('/plans');
}
