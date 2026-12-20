import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {listenCameraRequests,requestCamera} from '../src/core/cameraRequest';
import {stopAll} from '../src/core/feedback';
import {handleUtterance} from '../src/core/voice';

describe('Camera intent delivery',()=>{
  const run=vi.fn();
  let detach:()=>void;
  beforeEach(()=>{
    vi.useFakeTimers();
    vi.stubGlobal('location',{hash:'#/'});
    vi.stubGlobal('window',{setTimeout});
    vi.stubGlobal('document',{hidden:false,querySelector:()=>null,querySelectorAll:()=>[]});
    run.mockClear();
  });
  afterEach(()=>{
    detach();
    stopAll();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  it('delivers the latest request once, including actions in the current session',()=>{
    handleUtterance('read text','ask');
    detach=listenCameraRequests('/see',run);
    vi.runAllTimers();
    handleUtterance('describe','ask');
    handleUtterance('read handwriting','ask');
    vi.runAllTimers();
    detach();
    location.hash='#/see?start=1';
    detach=listenCameraRequests('/see',run);
    vi.runAllTimers();
    expect(run.mock.calls).toEqual([['read'],['handwriting']]);
  });
  it.each(['stop','navigate','hidden','obscured','expired','open walk'])('rejects stale or passive actions after %s',reason=>{
    if(reason==='open walk') handleUtterance('open walk');
    else requestCamera('/guide','start');
    if(reason==='expired') vi.advanceTimersByTime(10001);
    detach=listenCameraRequests('/guide',run);
    if(reason==='stop') stopAll();
    if(reason==='navigate') location.hash='#/';
    if(reason==='hidden') Object.assign(document,{hidden:true});
    if(reason==='obscured') Object.assign(document,{querySelector:()=>({})});
    vi.runAllTimers();
    expect(run).not.toHaveBeenCalled();
  });
});
