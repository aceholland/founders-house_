import { feedback, Priority, type FeedbackEvent } from '../../core/feedback';
import { observe } from '../../core/context5';
import { SoundFocus, SOUND_TYPES } from './alerts';

/** The same alert arbitration is used by See, Walk and Sound.
 * Only type names from the built-in vocabulary leave this module. */
export class SoundOutput {
  private readonly focus = new SoundFocus();
  private last = '';
  private latest:FeedbackEvent[]=[];
  constructor(private readonly source:string){}

  update(events:FeedbackEvent[], now:number){
    this.latest=events;
    const primary=this.focus.choose(events,now);
    const value=primary[0];
    feedback.replace(this.source,primary);
    if((value?.key??'')!==this.last){
      this.last=value?.key??'';
      const known=SOUND_TYPES.find(t=>t.id===this.last);
      observe('sound',value ? (known ? 'Possible '+known.id+' sound' : 'Taught sound detected') : '',
        {urgent:value?.priority===Priority.DANGER});
    }
    return value;
  }
  dismiss(key:string){
    const now=performance.now();
    this.focus.dismiss(key,now);
    this.update(this.latest,now);
  }
  clear(){
    this.focus.reset();
    this.latest=[];
    feedback.clear(this.source);
    if(this.last)observe('sound','');
    this.last='';
  }
}
