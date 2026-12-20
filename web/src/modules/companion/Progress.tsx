import {useRoute} from '../../core/nav';
import {previousStep} from './session';
import {Priority,useCaption} from '../../core/feedback';
import {useJourney,endJourney,returnToJourney,advanceJourney} from './session';
import {steps} from './planner';
import {Icon} from '../../ui/Icon';

export function JourneyProgress(){
  const active=useJourney(),{path}=useRoute(),{event}=useCaption();
  if(!active||event?.priority===Priority.DANGER)return null;
  const current=active.tools[active.index],next=active.tools[active.index+1];
  const here=path==='/'+current;
  return <aside className="v5-progress" aria-label="Active plan">
    <div role="status"><strong>Step {active.index+1} of {active.tools.length}</strong><span> · {steps[current][0]}</span></div>
    <div>
      <button onClick={here?advanceJourney:returnToJourney}>
        {here?(next?'Next · '+steps[next][0]:'Finish plan'):'Resume plan'}<Icon name="arrow" size={18}/>
      </button>
      {here&&active.index>0&&<button aria-label="Previous plan step" onClick={previousStep}>Back a step</button>}
      <button aria-label="End plan" onClick={endJourney}><Icon name="x"/></button>
    </div>
  </aside>;
}
