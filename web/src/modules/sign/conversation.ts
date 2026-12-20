import { onStopAll } from '../../core/feedback';
import { navigate } from '../../core/nav';

/** A one-use request from an explicit "Switch to live captions" action.
 * A URL, reload, or captured utterance cannot start a microphone. */
let deadline=0;
export function requestLiveCaptions(){
  deadline=performance.now()+5000;
  navigate('/talk');
}
export function consumeCaptionRequest(){
  const requested=deadline>performance.now();
  deadline=0;
  return requested;
}
onStopAll(()=>{deadline=0;});

/** Some recognizers send the same final result again after an endpoint. Preserve
 * deliberate repetition outside a short interval. Never merge distinct phrases. */
export class CaptionGate {
  private previous='';
  private at=-Infinity;
  accept(text:string,now:number) {
    const key=text.normalize('NFC').trim().toLowerCase().replace(/\s+/g,' ').replace(/[.!,?।]+$/u,'');
    if(!key || (key===this.previous&&now-this.at>=0&&now-this.at<1250))return false;
    this.previous=key;this.at=now;
    return true;
  }
  reset(){this.previous='';this.at=-Infinity;}
}
