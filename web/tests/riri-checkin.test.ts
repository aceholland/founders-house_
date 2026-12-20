import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { feedback, Priority, stopAll } from '../src/core/feedback';
import { HAPTICS } from '../src/core/haptics';
import { updateProfile, resetProfile } from '../src/core/profile';
import { currentResources, releaseResources } from '../src/core/resources';
import { acknowledge, clearHistory, end, getCheckIns, parsePlace, snooze, startBattery, startCheckIn, startPlace } from '../src/modules/checkin/session';

const device = vi.hoisted(() => ({status:vi.fn(),available:vi.fn()}));
vi.mock('../src/core/assistant',()=>({android:device,liveActions:device.available}));

const minute=60_000;
const vibrate=vi.fn();
const clearWatch=vi.fn();
let onFix: PositionCallback;
let onError: PositionErrorCallback;
const watchPosition=vi.fn((cb: PositionCallback, err: PositionErrorCallback) => {onFix=cb;onError=err;return 55;});
function fix(latitude:number, accuracy=10, timestamp=Date.now()) {
  onFix({coords:{latitude,longitude:70,accuracy},timestamp} as GeolocationPosition);
  vi.advanceTimersByTime(1500);
}
function danger() {
  feedback.replace('hazard',[{key:'risk',priority:Priority.DANGER,risk:1,message:'Stop',haptic:'stop'}]);
}

describe('A43/44/60 • local foreground reminders',()=>{
  beforeEach(()=>{
    vi.useFakeTimers();
    updateProfile({speech:false,vibration:true});
    vi.stubGlobal('navigator',{vibrate,geolocation:{watchPosition,clearWatch}});
    device.available.mockReturnValue(true);
  });
  afterEach(()=>{
    stopAll();clearHistory();resetProfile();
    vi.useRealTimers();vi.unstubAllGlobals();vi.resetAllMocks();
    watchPosition.mockImplementation((cb,err)=>{onFix=cb;onError=err;return 55;});
  });
  it('requires an explicit start, validates times and holds only one timer',()=>{
    expect(currentResources()).toEqual([]);
    for(const bad of [0,1.5,61,Infinity,NaN])startCheckIn(bad);
    expect(getCheckIns().personal).toBeUndefined();
    startCheckIn(1);startCheckIn(60);
    releaseResources('route');
    vi.advanceTimersByTime(minute);
    expect(getCheckIns().personal?.waiting).toBe(true);
    expect(vibrate).toHaveBeenCalledExactlyOnceWith(HAPTICS.name);
    acknowledge();
    vi.advanceTimersByTime(3*60*minute);
    expect(getCheckIns().history[0].message).toMatch(/Checked in/);
    expect(currentResources()).toEqual([]);
  });
  it('limits snooze to two rounds and expires a missed reply locally',()=>{
    startCheckIn(1);snooze();
    vi.advanceTimersByTime(minute);
    for(let n=1;n<=2;n++){
      snooze(); expect(getCheckIns().personal).toMatchObject({waiting:false,snoozes:n});
      vi.advanceTimersByTime(5*minute);
      expect(getCheckIns().personal?.waiting).toBe(true);
    }
    snooze();
    expect(getCheckIns().personal).toMatchObject({waiting:true,snoozes:2});
    vi.advanceTimersByTime(5*minute);
    expect(getCheckIns().personal).toBeUndefined();
    expect(getCheckIns().history[0].message).toMatch(/expired.*No message/);
    expect(getCheckIns().history.length).toBeLessThanOrEqual(6);
    expect(vibrate).toHaveBeenCalledTimes(3);
    expect(device.status).not.toHaveBeenCalled();
    expect(watchPosition).not.toHaveBeenCalled();
  });
  it('does not buzz over danger or after cancelling a pending reminder',()=>{
    startCheckIn(1); danger();
    vi.advanceTimersByTime(minute);end('personal');
    feedback.clear('hazard');
    vi.advanceTimersByTime(minute);
    expect(vibrate).not.toHaveBeenCalledWith(HAPTICS.name);
  });
  it('rejects empty, non-decimal or out-of-range targets',()=>{
    for(const lat of ['',' ','91','0x10','Infinity','1e1']) expect(parsePlace(lat,'1')).toBeUndefined();
    expect(parsePlace('-1.4','-180.1')).toBeUndefined();
    expect(parsePlace('-1.4','-179')).toEqual({lat:-1.4,lon:-179});
    startPlace('   ',30);startPlace('test',30,{lat:25,lon:190});startPlace('test',900);
    expect(watchPosition).not.toHaveBeenCalled();
  });
  it('requires leaving the area and two reliable return fixes, suppressing false entries',()=>{
    startPlace('Secret place',30);
    releaseResources('route');
    expect(currentResources()).toContain('location');
    fix(10);fix(10);fix(10);
    fix(10.01,500);fix(10);fix(10);
    expect(vibrate).not.toHaveBeenCalled();
    fix(10.01);fix(10,50,Date.now()-90_000);
    fix(10);fix(10,300);fix(10);
    expect(vibrate).not.toHaveBeenCalled();
    fix(10);
    expect(vibrate).toHaveBeenCalledExactlyOnceWith(HAPTICS.doorbell);
    expect(clearWatch).toHaveBeenCalledExactlyOnceWith(55);
    expect(JSON.stringify(getCheckIns())).not.toContain('Secret place');
    fix(10);fix(10);
    expect(vibrate).toHaveBeenCalledTimes(1);
  });
  it('ends the location watch on permission loss, deletion, Stop or expiry',()=>{
    for(const cancel of [()=>onError({code:1} as GeolocationPositionError),()=>end('place'),stopAll,()=>vi.advanceTimersByTime(15*minute)]) {
      startPlace('Library',15,{lat:10,lon:70});
      fix(11);cancel();fix(10);fix(10);
      expect(getCheckIns().place).toBeUndefined();
      expect(currentResources()).toEqual([]);
    }
    expect(clearWatch).toHaveBeenCalledTimes(4);
    expect(vibrate).not.toHaveBeenCalledWith(HAPTICS.doorbell);
  });
  it('handles an immediate denial before watchPosition returns',()=>{
    watchPosition.mockImplementationOnce((_cb,err)=>{err({code:1} as GeolocationPositionError);return 57;});
    startPlace('Home',30);
    expect(clearWatch).toHaveBeenCalledExactlyOnceWith(57);
    expect(getCheckIns().history[0].message).toContain('denied');
  });
  it('stops all sessions on Stop, rejecting battery results arriving afterward',async()=>{
    let complete!:(info:{battery:number;charging:boolean})=>void;
    device.status.mockReturnValueOnce(new Promise(resolve=>{complete=resolve;}));
    startCheckIn(1);startBattery();startPlace('Door',30);
    stopAll();
    complete({battery:1,charging:false});
    await vi.advanceTimersByTimeAsync(60*minute);
    expect(currentResources()).toEqual([]);
    expect(vibrate).not.toHaveBeenCalledWith(HAPTICS.custom);
    expect(vibrate).not.toHaveBeenCalledWith(HAPTICS.name);
    expect(clearWatch).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
  it('warns once at low battery across routes and ignores plugged-in readings',async()=>{
    device.status.mockResolvedValueOnce({battery:8,charging:true})
      .mockResolvedValueOnce({battery:21,charging:false})
      .mockResolvedValue({battery:20,charging:false});
    startBattery();startBattery();
    releaseResources('route');
    await vi.advanceTimersByTimeAsync(10*minute);
    expect(vibrate).toHaveBeenCalledExactlyOnceWith(HAPTICS.custom);
    expect(getCheckIns().battery).toBeUndefined();
    expect(device.status).toHaveBeenCalledTimes(3);
  });
  it('fails closed on unavailable, invalid or stalled battery readings',async()=>{
    device.available.mockReturnValueOnce(false);
    startBattery(); expect(device.status).not.toHaveBeenCalled();
    device.status.mockResolvedValueOnce({battery:-1,charging:false})
      .mockRejectedValueOnce(new Error('device offline'))
      .mockReturnValueOnce(new Promise(()=>{}));
    for(let i=0;i<3;i++) {
      startBattery();await vi.advanceTimersByTimeAsync(minute);
      expect(getCheckIns().battery).toBeUndefined();
    }
    expect(vibrate).not.toHaveBeenCalled();
  });
});
