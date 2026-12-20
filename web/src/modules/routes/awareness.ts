import { distanceToRoute, haversine, type LatLon } from './geo';
import { isFresh, type Pin, type PinKind } from './pins';
import { lookAheadPoint } from './steer';

export type Suggestion={kind:PinKind;at:LatLon;source:'manual'|'wheelchair'};

// Retain only the coordinates necessary to review a draft. Never persist a GPS
// trace, a whole Fix or all tags from an imported map node.
export function queueObservation(queue:Suggestion[], item:Suggestion):Suggestion[]{
  if(!Number.isFinite(item.at.lat)||Math.abs(item.at.lat)>90||
    !Number.isFinite(item.at.lon)||Math.abs(item.at.lon)>180)return queue;
  const row={kind:item.kind,source:item.source,at:{lat:item.at.lat,lon:item.at.lon}};
  if(item.source==='manual')return [row,...queue.filter(s=>s.source==='wheelchair')];
  if(queue.filter(s=>s.source==='wheelchair').length>=12||
    queue.some(s=>s.kind===item.kind&&haversine(s.at,item.at)<12))return queue;
  return [...queue,row];
}

/** Use route progress rather than the phone angle. Exclude pins behind the
 * current position and around a bend on nearby unrelated streets. */
export function nextReport(at:LatLon, path:LatLon[], pins:Pin[], seen:ReadonlySet<string>, now=Date.now()){
  const position=lookAheadPoint(at,path);
  if(!position)return;
  let best:{pin:Pin;distance:number}|undefined;
  for(const pin of pins){
    if(seen.has(pin.id)||!isFresh(pin,now))continue;
    const distance=haversine(at,pin);
    if(distance>25||distanceToRoute(pin,path)>9)continue;
    const target=lookAheadPoint(pin,path);
    if(!target)continue;
    const progress=position.remaining-target.remaining;
    if(progress< -3||progress>30)continue;
    if(!best||distance<best.distance)best={pin,distance};
  }
  return best;
}
