import { useEffect, useMemo, useRef, useState } from 'react';
import { announce, onStopAll } from '../../core/feedback';
import { observe } from '../../core/context5';
import { asset } from '../../core/models';
import { android, liveActions } from '../../core/assistant';
import { AIDS, aidFor, updateProfile, useProfile } from '../../core/profile';
import { Fix, getPositionOnce, requestMotionPermission, useGeolocation } from '../../core/sensors';
import { ownResource, ResourceOwner } from '../../core/resources';
import { Icon } from '../../ui/Icon';
import { Big, Button, Card, More, Note, Pill, Screen, Segmented, Toggle } from '../../ui/kit';
import { haversine, LatLon } from './geo';
import { astar, buildGraph, entranceCheck, nearestNode, OsmData, parseGeoJson, parseOsm, reachable, Route, routeSteps, surfaceReview, unverified } from './graph';
import { addPin, confidence, confirmPin, exportPins, importPins, isConfirmed, PIN_LABEL, PinKind, removePin, usePins } from './pins';
import { SurfaceSensor, surfaceLocation } from './surfaceSensor';
import { setActiveRoute, routeGuidance, RouteCueGate } from './steer';
import { nextReport, queueObservation, type Suggestion } from './awareness';
import { guidanceFix, useCameraHeading } from '../../core/heading';
import { schoolMap, rehearsalReport } from './school';
import { navigate, useRoute } from '../../core/nav';
import { useVoiceActions } from '../../core/voice';
import { similarity } from '../kiosk/kiosk';
import { clearDestination, readDestination } from './destination';
import { EntranceCard } from './EntrancePanel';
import { entranceKey } from './entranceCard';

type TapMode = 'start' | 'end' | 'pin';

const PIN_COLOR: Record<PinKind, string> = {
  kerb: '#d92d20', step: '#d92d20', blocked: '#7a1d14', bump: '#e08a00', rough: '#c7a100', steep: '#9b51e0', obstacle: '#2563eb'
};

export function RoutesScreen() {
  const practice=useRoute().params.get('practice')==='school';
  return <Routing key={practice?'school':'live'} practice={practice}/>;
}

function Routing({practice}:{practice:boolean}) {
  const profile=useProfile();
  const [practiceAid,setPracticeAid]=useState('manual');
  const p=practice?{...profile,aid:practiceAid}:profile;
  const selectAid=(next:string)=>practice?setPracticeAid(next):updateProfile({aid:next});
  const aid = aidFor(p);
  const livePins=usePins();
  const [temporary,setTemporary]=useState<typeof livePins>([]);
  const pins=practice?temporary:livePins;
  const [osm,setOsm]=useState<OsmData|null>(()=>practice?schoolMap():null);
  const [mapName, setMapName] = useState(practice?'Practice school':'Cubbon Park, Bengaluru');
  const [loadError, setLoadError] = useState('');
  const [start, setStart] = useState<string | null>(practice?'1':null);
  const [end, setEnd] = useState<string | null>(practice?'2':null);
  const [desired, setDesired] = useState(()=>practice?'':readDestination());
  const [tap, setTap] = useState<TapMode>('start');
  const [pinKind, setPinKind] = useState<PinKind>('kerb');
  const [heat, setHeat] = useState(false);
  const [follow, setFollow] = useState(false);
  const [view, setView] = useState<{ cx: number; cy: number; scale: number } | null>(null);
  const [surfaceOn, setSurfaceOn] = useState(false);
  const [surfaceMsg, setSurfaceMsg] = useState('');
  const [pending,setPending]=useState<Suggestion[]>([]);
  const suggestion=pending[0];
  const setSuggestion=(item:Suggestion|null)=>setPending(queue=>item?queueObservation(queue,item):queue.slice(1));
  const [motionDetail,setMotionDetail]=useState('');
  const cueGate=useRef(new RouteCueGate());
  const [exportText, setExportText] = useState('');
  const [selfTest, setSelfTest] = useState('');
  const sensor = useRef<ResourceOwner | null>(null);
  const geo = useGeolocation(follow || surfaceOn);
  const compass = useCameraHeading(follow);
  const [gpsMessage, setGpsMessage] = useState('');
  const [arrival,setArrival]=useState('');
  const lastCue = useRef('');
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ x: number; y: number; cx: number; cy: number; moved: boolean } | null>(null);
  const spokenStep = useRef(-1);
  const spokenPins = useRef(new Set<string>());
  const fileInput = useRef<HTMLInputElement>(null);
  const pinInput = useRef<HTMLInputElement>(null);

  const mapLoad=useRef(0);
  useEffect(() => {
    if(practice)return;
    const id=++mapLoad.current;
    fetch(asset('maps/cubbon_park.osm')).then((r) => r.text()).then((t) => {
      if(id===mapLoad.current)setOsm(parseOsm(t));
    }).catch((e) => {if(id===mapLoad.current)setLoadError(String(e));});
    return ()=>{mapLoad.current++;};
  }, []);
  useEffect(() => onStopAll(() => {
    setTemporary([]);setFollow(false); sensor.current?.release(); setSurfaceOn(false);
    setPending([]);setMotionDetail('');setExportText(''); setSurfaceMsg(''); setActiveRoute(null); setDesired('');setArrival('');
    observe('mobility','');
  }), []);
  useEffect(() => () => sensor.current?.release(), []);

  const graph = useMemo(() => (osm ? buildGraph(osm, aid, pins, p.widthCm) : null), [osm, aid, pins, p.widthCm]);

  // Projection: local equirectangular metres.
  const proj = useMemo(() => {
    if (!graph) return null;
    const ids = [...graph.adj.keys()];
    const lats = ids.map((i) => graph.nodes.get(i)!.lat), lons = ids.map((i) => graph.nodes.get(i)!.lon);
    const minLat = Math.min(...lats), maxLat = Math.max(...lats), minLon = Math.min(...lons), maxLon = Math.max(...lons);
    const k = Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180) * 111320;
    const toXY = (pt: LatLon) => ({ x: (pt.lon - minLon) * k, y: (maxLat - pt.lat) * 110540 });
    const toLL = (x: number, y: number): LatLon => ({ lon: x / k + minLon, lat: maxLat - y / 110540 });
    const w = (maxLon - minLon) * k, h = (maxLat - minLat) * 110540;
    return { toXY, toLL, w, h };
  }, [graph]);

  useEffect(() => { if (proj && !view) setView({ cx: proj.w / 2, cy: proj.h / 2, scale: 1 }); }, [proj]); // eslint-disable-line

  const places = useMemo(() => {
    if (!graph) return [] as { id: string; name: string }[];
    const named = [...graph.nodes.values()].filter((n) => n.tags.name && graph.adj.has(n.id)).map((n) => ({ id: n.id, name: n.tags.name }));
    for (const n of graph.nodes.values()) {
      if (n.tags.name && !graph.adj.has(n.id)) {
        const near = nearestNode(graph, n, 60);
        if (near) named.push({ id: near, name: n.tags.name });
      }
    }
    return named.sort((a, b) => a.name.localeCompare(b.name));
  }, [graph]);

  useEffect(() => { clearDestination(); }, []);
  useEffect(() => {
    if (!desired || !graph) return;
    const matches = places.filter(place => place.name.toLowerCase() === desired.toLowerCase());
    if (matches.length === 1) {
      setEnd(matches[0].id);
      announce(`Destination ${desired}. Choose your starting point.`);
      setDesired('');
    }
  }, [desired, places, graph]);

  const route: Route | null = useMemo(() => (graph && start && end ? astar(graph, start, end) : null), [graph, start, end]);
  useEffect(() => {
    setFollow(false);
    setArrival('');
    spokenStep.current = -1;
    spokenPins.current.clear();
    lastCue.current = '';
  }, [route]);

  // Zoom the map to fit the route so it is easy to see.
  useEffect(() => {
    if (!route || !proj || !graph) return;
    const pts = route.nodes.map((id) => proj.toXY(graph.nodes.get(id)!));
    const xs = pts.map((q) => q.x), ys = pts.map((q) => q.y);
    const bw = Math.max(60, Math.max(...xs) - Math.min(...xs)), bh = Math.max(60, Math.max(...ys) - Math.min(...ys));
    const scale = Math.min(12, Math.max(1, Math.min(proj.w / (bw * 1.5), proj.h / (bh * 1.5))));
    setView({ cx: (Math.max(...xs) + Math.min(...xs)) / 2, cy: (Math.max(...ys) + Math.min(...ys)) / 2, scale });
  }, [route, proj, graph]);
  const steps = useMemo(() => (graph && route ? routeSteps(graph, route) : []), [graph, route]);
  const blockedCount = useMemo(() => (graph ? graph.edges.filter((e) => !Number.isFinite(e.cost)).length / 2 : 0), [graph]);

  const speed = aid.stepsAllowed ? 1.2 : 1.0;
  const unknown = route ? unverified(route).join(' and ') : '';
  const destination = graph && end ? graph.nodes.get(end) : undefined;
  const placeNames = places.filter(place => place.id === end);
  const entrancePlace = placeNames.length === 1 ? placeNames[0].name : 'Selected map point';
  const entranceStorage = destination ? entranceKey(destination, entrancePlace) : '';
  const entrance = destination ? entranceCheck(destination, aid, p.widthCm) : '';
  const surfaces = route && !aid.stepsAllowed ? surfaceReview(route) : '';
  useEffect(()=>{
    if(practice)return;
    const restricted=aid.stepsAllowed?'Walking route':'Step-free route';
    const state=route?(follow?'GPS guidance active':'Proposed route for review'):start&&end?'No mapped route found':'';
    const label=state?[restricted,state,unknown?'Unverified '+unknown:''].filter(Boolean).join('. '):'';
    observe('mobility',surfaceOn?'Wheelchair surface checks active':label);
    return ()=>observe('mobility','');
  },[!!route,follow,aid.stepsAllowed,unknown,!!start,!!end,surfaceOn]);
  const summary = route
    ? `${Math.round(route.length)} metres, about ${Math.max(1, Math.round(route.length / speed / 60))} minutes. ${steps.length} directions.${unknown ? ' Check ' + unknown + ' before travelling. Some measurements are missing.' : ''}`
    : start && end ? `No route found for ${aid.title.toLowerCase()} between these points.` : '';

  const readRoute = () => {
    if (!route) return;
    const parts = steps.map((s) => `${s.text}, ${Math.round(s.metres)} metres${s.pins.length ? `. Caution: ${s.pins.map((x) => PIN_LABEL[x.kind].toLowerCase()).join(', ')} reported` : ''}`);
    announce(`${practice?'Practice route. ':''}${summary} ${surfaces} ${parts.join('. ')}. ${entrance}`);
  };

  // GPS follow: announce upcoming steps and hazards (Soundscape-style callouts).
  useEffect(() => {
    if (!follow || !graph || !route) { lastCue.current = ''; cueGate.current.reset();setGpsMessage(''); return; }
    setArrival('');
    const points = route.nodes.map(id => graph.nodes.get(id)!);
    const check = () => {
      const here = geo.error ? null : geo.fix;
      const now=Date.now();
      const guide = cueGate.current.update(routeGuidance(here, points, compass(), now, entrance),now);
      setGpsMessage(guide.message);
      const key = guide.event?.key ?? guide.status;
      const changed = key !== lastCue.current;
      if (here && guide.status === 'following') {
        const report=nextReport(here,points,pins,spokenPins.current,now);
        if(report){
          const {pin,distance}=report;
          spokenPins.current.add(pin.id);
          const alert=`${isConfirmed(pin)?'Multiple reports':'Unverified report'}. ${PIN_LABEL[pin.kind]} nearby, about ${Math.max(5, Math.round(distance / 5) * 5)} metres.`;
          setGpsMessage(alert);
          announce(alert,{haptic:'distant'});
          observe('mobility','Reported '+PIN_LABEL[pin.kind].toLowerCase()+' on route');
          return;
        }
        if (!changed || !guide.event) {
          const i = steps.findIndex((s, i) => i > spokenStep.current && haversine(here, graph.nodes.get(s.at)!) + here.accuracy < 15);
          if (i >= 0) {
            spokenStep.current = i;
            announce(`${steps[i].text}. ${Math.round(steps[i].metres)} metres.`);
          }
        }
      }
      lastCue.current = key;
      if (changed && guide.event) announce(guide.message, { haptic: guide.event.haptic });
      if (guide.status === 'near'){setArrival(guide.message);setFollow(false);}
    };
    check();
    const timer = setInterval(check, 1500);
    return () => clearInterval(timer);
  }, [follow, graph, route, geo.fix, geo.error, pins, steps, entrance]);

  const clientToLL = (clientX: number, clientY: number): LatLon | null => {
    const el = svg.current;
    if (!el || !proj) return null;
    const pt = el.createSVGPoint();
    pt.x = clientX; pt.y = clientY;
    const m = el.getScreenCTM();
    if (!m) return null;
    const q = pt.matrixTransform(m.inverse());
    return proj.toLL(q.x, q.y);
  };

  const onMapTap = (clientX: number, clientY: number) => {
    const ll = clientToLL(clientX, clientY);
    if (!ll || !graph) return;
    if (tap === 'pin') { setSuggestion({ kind: pinKind, at: ll, source: 'manual' }); announce(`Review the ${PIN_LABEL[pinKind].toLowerCase()} report below the map.`); return; }
    const id = nearestNode(graph, ll, 60);
    if (!id) { announce('No path near that point.'); return; }
    if (tap === 'start') { setStart(id); setTap('end'); announce('Start set. Now choose the destination.'); }
    else { setEnd(id); announce('Destination set.'); }
  };

  const useMyLocation = async () => {
    if(practice){announce('Location is off for the practice map.');return;}
    const owner = ownResource('route-start', { exclusive: true });
    const fix = await getPositionOnce();
    if (!owner.active) return;
    owner.release();
    if (!guidanceFix(fix) || !graph) { announce('An accurate location is not available.'); return; }
    const id = nearestNode(graph, fix, 20);
    if (!id) { announce('You are not inside this map area.'); return; }
    setStart(id); setTap('end');
    announce('Start set to a nearby mapped path. Check your location.');
  };

  const toggleSurface = async () => {
    if(practice){announce('Ride recording is off for practice.');return;}
    if (sensor.current?.active) { sensor.current.release(); setSurfaceMsg(''); setMotionDetail('');return; }
    const owner = ownResource('ride', { exclusive: true });
    sensor.current = owner;
    owner.cleanup(() => setSurfaceOn(false));
    const granted = await requestMotionPermission();
    if (!owner.active) return;
    if (!granted) { owner.release(); setSurfaceMsg('Motion access declined. Add a report on the map.'); return; }
    const s = new SurfaceSensor((r) => {
      if (!owner.active) return;
      setMotionDetail(`Smooth ${Math.round(r.probabilities[0] * 100)}% · rough ${Math.round(r.probabilities[1] * 100)}% · bump ${Math.round(r.probabilities[2] * 100)}%`);
      if (r.kind) {
        const kind: PinKind = r.kind === 'bump' ? 'bump' : 'rough';
        const fix = surfaceLocation(rideLocations.current, r.observedAt);
        if (!fix) {
          setMotionDetail('Possible bump or rough surface. Location uncertain. Mark the map manually.');
          return;
        }
        setSuggestion({kind,at:fix,source:'wheelchair'});
      }
    }, () => {
      if (owner.active) { owner.release(); setSurfaceMsg('Surface sensing stopped. No report was added.'); }
    });
    setSurfaceMsg('Starting motion sensors…');
    owner.cleanup(() => s.stop());
    setSurfaceOn(true);
    const err = await s.start();
    if (!owner.active) return;
    if (err) { owner.release(); setSurfaceMsg(err); return; }
    setSurfaceMsg('Recording. Keep the phone on the chair, not in your hand.');
  };

  const rideLocations = useRef<Fix[]>([]);
  useEffect(() => {
    if (!surfaceOn || geo.error || !geo.fix) { rideLocations.current = []; return; }
    rideLocations.current = [...rideLocations.current.filter(f => Date.now() - f.at < 6000), geo.fix].slice(-30);
  }, [surfaceOn, geo.fix, geo.error]);
  const download = () => {
    if(liveActions()){
      if(exportText!==exportPins()){setExportText(exportPins());announce('Reports changed. Review the new preview first.');return;}
      void android.exportReports({json:exportText}).then(result=>{
        if(result.saved)setExportText('');
        announce(result.saved?'Reports saved.':'Export cancelled.');
      }).catch(()=>announce('Export unavailable. Check the reports and try another location.'));
      return;
    }
    const file = new File([exportText], 'riri-reports.json', { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file); a.download = file.name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  };

  const runSelfTest = () => {
    if (!graph) return;
    const ids = [...graph.adj.keys()];
    let agree = 0, found = 0;
    for (let i = 0; i < 300; i++) {
      const a = ids[Math.floor(Math.random() * ids.length)], b = ids[Math.floor(Math.random() * ids.length)];
      const r = astar(graph, a, b);
      const reach = reachable(graph, a).has(b);
      if (!!r === reach) agree++;
      if (r) found++;
    }
    setSelfTest(`${agree} of 300 random trips agree with an independent flood fill (${found} had a route) for the ${aid.title.toLowerCase()} profile.`);
  };

  const walkWithGuide = () => {
    if(practice){readRoute();return;}
    if (!route || !graph) return;
    const pts = route.nodes.map((id) => ({ lat: graph.nodes.get(id)!.lat, lon: graph.nodes.get(id)!.lon }));
    setActiveRoute({ name: `${places.find((x) => x.id === start)?.name ?? 'start'} to ${places.find((x) => x.id === end)?.name ?? 'destination'}`, points: pts, entrance });
    navigate('/guide');
  };
  const findPlace = (q: string) => {
    const scored = places.map((pl) => ({ pl, s: similarity(q, pl.name) })).sort((a, b) => b.s - a.s);
    return scored[0] && scored[0].s >= 0.6 ? scored[0].pl : null;
  };
  function switchMap(){
    if(!practice&&(surfaceOn||follow||pending.length)){
      announce('Stop following or recording and finish any pending reports before practicing.');return;
    }
    navigate(practice?'/routes':'/routes?practice=school');
  }
  function markStart(){
    if(start&&graph)setSuggestion({kind:pinKind,at:graph.nodes.get(start)!,source:'manual'});
  }
  function confirmReport(){
    if(!suggestion)return;
    if(practice)setTemporary(prev=>rehearsalReport(prev,suggestion.kind,suggestion.at));
    else addPin(suggestion.kind,suggestion.at,suggestion.source);
    setSuggestion(null);
    announce(practice?'Practice report added for this session.':'Saved on this device.');
  }
  useVoiceActions('Routes', [
    {say:['try school route','practice school route'],run:()=>{if(!practice)switchMap();}},
    {say:['exit practice','leave practice map'],run:()=>{if(practice)switchMap();}},
    {say:['mark selected start'],run:markStart},
    {say:['rough surface'],run:()=>{setTap('pin');setPinKind('rough');announce('Rough surface. Select a point or say mark selected start.');}},
    {say:['confirm report'],run:confirmReport},
    { say: ['route to', 'take me to', 'go to', 'navigate to'], run: (rest) => {
      const pl = findPlace(rest);
      if (!pl) { announce(`I could not find ${rest}. Places are: ${places.map((x) => x.name).join(', ')}.`); return; }
      setEnd(pl.id);
      announce('Destination '+pl.name+'.'+(!start?' Choose a starting point or say start from my location.':''));
    } },
    { say: ['start from my location','use my location'],run:()=>void useMyLocation() },
    { say: ['from', 'start from'], acceptsRest:true, run: (rest) => { const pl = findPlace(rest); if (pl) { setStart(pl.id); announce(`Start: ${pl.name}.`); } } },
    { say: ['read route', 'read route aloud', 'directions', 'read directions'], run: readRoute },
    { say: ['check entrance', 'entrance', 'door width'], run: () => announce(entrance || 'Choose the destination first.') },
    { say: ['follow', 'start walking', 'follow route'], run: () => { if(practice){readRoute();return;} if (route) { spokenStep.current = -1; spokenPins.current.clear(); setFollow(true); announce('Following the route.'); } } },
    { say: ['walk with guide','roll with guide','roll with riri','walk with riri', 'guide me'], run: () => { if (route) walkWithGuide(); } },
    { say:['stop following','pause directions'],run:()=>setFollow(false) },
    { say: ['list places', 'where can i go', 'places'], run: () => announce(`Places: ${places.map((x) => x.name).join(', ')}.`) },
    { say: ['wheelchair','manual wheelchair'], run: () => selectAid('manual') },
    { say: ['walking'], run: () => selectAid('foot') },
    { say: ['record ride', 'record my ride','start roll mode'], run: () => {if(!sensor.current?.active)void toggleSurface();} },
    { say: ['stop recording ride','stop roll mode'],run:()=>{if(sensor.current?.active)void toggleSurface();} }
  ]);

  const V = view && proj ? { w: proj.w / view.scale, h: proj.h / view.scale } : null;
  const viewBox = V && view ? `${view.cx - V.w / 2 - 20} ${view.cy - V.h / 2 - 20} ${V.w + 40} ${V.h + 40}` : '0 0 100 100';
  const sw = V ? Math.max(1.2, V.w / 260) : 2;

  const edgePaths = useMemo(() => {
    if (!graph || !proj) return { ok: '', blocked: '' };
    let ok = '', blocked = '';
    const done = new Set<string>();
    for (const e of graph.edges) {
      const key = e.from < e.to ? `${e.from}-${e.to}` : `${e.to}-${e.from}`;
      if (done.has(key)) continue;
      done.add(key);
      const a = proj.toXY(graph.nodes.get(e.from)!), b = proj.toXY(graph.nodes.get(e.to)!);
      const seg = `M${a.x.toFixed(1)} ${a.y.toFixed(1)}L${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
      if (Number.isFinite(e.cost)) ok += seg; else blocked += seg;
    }
    return { ok, blocked };
  }, [graph, proj]);

  const routePath = route && proj && graph ? route.nodes.map((id, i) => { const q = proj.toXY(graph.nodes.get(id)!); return `${i ? 'L' : 'M'}${q.x.toFixed(1)} ${q.y.toFixed(1)}`; }).join('') : '';
  const marker = (id: string | null) => (id && proj && graph ? proj.toXY(graph.nodes.get(id)!) : null);
  const sP = marker(start), eP = marker(end);
  const me = geo.fix && proj ? proj.toXY(geo.fix) : null;

  return (
    <Screen title="Routes & hazards" subtitle="Accessible routing and a shared hazard map" tone="movement" icon="map">
      <Card>
        {practice?<><h2>School route practice</h2>
          <Note>Fictional map. No GPS or live directions. Reports and entrance notes disappear when you leave practice.</Note>
          <Button onClick={switchMap}>Exit practice map</Button></>:<>
          <Button icon="route" onClick={() => navigate('/trip?stage=route')}>Try the sample clinic map</Button>
          <Button icon="map" onClick={switchMap} disabled={surfaceOn||follow||!!pending.length}>Try school route</Button>
          {loadError&&graph&&<Note kind="warn">{loadError}</Note>}
        </>}
        {desired && graph && <Note kind="warn">No unique match for “{desired}” on this map. Choose a destination or import another map.</Note>}
        <div className="field">
          <label htmlFor="aid-r">Route for</label>
          <select id="aid-r" value={p.aid} onChange={(e) => selectAid(e.target.value)}>
            {AIDS.map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}
          </select>
        </div>
        <div className="two-col">
          <div className="field">
            <label htmlFor="from">From</label>
            <select id="from" value={start ?? ''} onChange={(e) => setStart(e.target.value || null)}>
              <option value="">Tap the map or pick…</option>
              {places.map((pl) => <option key={`s${pl.id}${pl.name}`} value={pl.id}>{pl.name}</option>)}
              {start && !places.some((pl) => pl.id === start) && <option value={start}>Point on map</option>}
            </select>
          </div>
          <div className="field">
            <label htmlFor="to">To</label>
            <select id="to" value={end ?? ''} onChange={(e) => { setEnd(e.target.value || null); setDesired(''); }}>
              <option value="">Tap the map or pick…</option>
              {places.map((pl) => <option key={`e${pl.id}${pl.name}`} value={pl.id}>{pl.name}</option>)}
              {end && !places.some((pl) => pl.id === end) && <option value={end}>Point on map</option>}
            </select>
          </div>
        </div>
        {!practice&&<Button kind="ghost" icon="target" onClick={useMyLocation}>Start from my location</Button>}
        {entrance && <Note>{entrance}</Note>}
        {destination && <EntranceCard practice={practice} key={entranceStorage} storageKey={entranceStorage} place={entrancePlace} hindi={p.language === 'hi-IN'}/>}
      </Card>

      <Card className="map-card">
        <div className="map-toolbar">
          <Segmented label="Tap on map sets" value={tap} onChange={setTap} options={[{ value: 'start', label: 'Start' }, { value: 'end', label: 'End' }, { value: 'pin', label: 'Hazard' }]} />
          <div className="zoom">
            <button className="icon-btn" aria-label="Zoom in" onClick={() => view && setView({ ...view, scale: Math.min(12, view.scale * 1.6) })}><Icon name="plus" /></button>
            <button className="icon-btn" aria-label="Zoom out" onClick={() => view && setView({ ...view, scale: Math.max(1, view.scale / 1.6) })}><span className="minus" aria-hidden>−</span></button>
          </div>
        </div>
        {tap === 'pin' && (
          <div className="chips">
            {(Object.keys(PIN_LABEL) as PinKind[]).map((k) => <button key={k} className={`chip ${pinKind === k ? 'chip-on' : ''}`} onClick={() => setPinKind(k)}>{PIN_LABEL[k]}</button>)}
            <Button disabled={!start} onClick={markStart}>Mark selected start</Button>
          </div>
        )}
        <div className="map">
          {!graph && <p className="muted center">{loadError || 'Loading map…'}</p>}
          {graph && (
            <svg ref={svg} viewBox={viewBox} role="img" aria-label={`Map of ${mapName}. ${summary}`}
              onPointerDown={(e) => { (e.target as Element).setPointerCapture?.(e.pointerId); if (view) drag.current = { x: e.clientX, y: e.clientY, cx: view.cx, cy: view.cy, moved: false }; }}
              onPointerMove={(e) => {
                const d = drag.current; const el = svg.current;
                if (!d || !view || !V || !el) return;
                const k = (V.w + 40) / el.clientWidth;
                const dx = e.clientX - d.x, dy = e.clientY - d.y;
                if (Math.abs(dx) + Math.abs(dy) > 6) d.moved = true;
                if (d.moved) setView({ ...view, cx: d.cx - dx * k, cy: d.cy - dy * k });
              }}
              onPointerUp={(e) => { const d = drag.current; drag.current = null; if (d && !d.moved) onMapTap(e.clientX, e.clientY); }}
              onWheel={(e) => view && setView({ ...view, scale: Math.min(12, Math.max(1, view.scale * (e.deltaY < 0 ? 1.2 : 1 / 1.2))) })}>
              <path d={edgePaths.ok} className="map-edge" strokeWidth={sw} />
              <path d={edgePaths.blocked} className="map-blocked" strokeWidth={sw} strokeDasharray={`${sw * 2} ${sw * 1.5}`} />
              {routePath && <path d={routePath} className="map-route" strokeWidth={sw * 3} />}
              {heat && proj && pins.map((pin) => { const q = proj.toXY(pin); return <circle key={`h${pin.id}`} cx={q.x} cy={q.y} r={sw * 14} className="map-heat" style={{ opacity: 0.15 + 0.4 * confidence(pin) }} />; })}
              {proj && pins.map((pin) => { const q = proj.toXY(pin); return <circle key={pin.id} cx={q.x} cy={q.y} r={sw * (isConfirmed(pin) ? 4 : 3)} fill={PIN_COLOR[pin.kind]} stroke="#fff" strokeWidth={sw * 0.8} opacity={0.4 + 0.6 * confidence(pin)}><title>{PIN_LABEL[pin.kind]}</title></circle>; })}
              {sP && <circle cx={sP.x} cy={sP.y} r={sw * 4.5} className="map-start" />}
              {eP && <circle cx={eP.x} cy={eP.y} r={sw * 4.5} className="map-end" />}
              {me && <circle cx={me.x} cy={me.y} r={sw * 3.5} className="map-me" />}
            </svg>
          )}
        </div>
        <div className="legend">
          <span><i className="lg lg-route" />Route</span><span><i className="lg lg-blocked" />Blocked for this aid ({Math.round(blockedCount)})</span><span><i className="lg lg-start" />Start</span><span><i className="lg lg-end" />End</span><span><i className="lg lg-pin" />Hazard</span>
        </div>
      </Card>

      {summary && (
        <Card>
          <Big className={route ? '' : 'warn'}>{summary}</Big>
          {surfaces && <p className="muted small">{surfaces}</p>}
          {route && (
            <>
              <ol className="steps">
                {steps.map((s, i) => (
                  <li key={i}>
                    <span>{s.text}</span><span className="muted small">{Math.round(s.metres)} m</span>
                    {s.pins.length > 0 && <span className="step-warn">Caution: {s.pins.map((x) => PIN_LABEL[x.kind].toLowerCase()).join(', ')}</span>}
                  </li>
                ))}
              </ol>
              <div className="button-row">
                <Button icon="sound" onClick={readRoute}>Read route aloud</Button>
                {!practice&&<><Button kind="primary" icon="eye" onClick={walkWithGuide}>{aid.id==='manual'||aid.id==='power'?'Roll with Riri':'Walk with Riri'}</Button>
                <Button kind={follow ? 'danger' : 'secondary'} icon="route" onClick={() => { spokenStep.current = -1; spokenPins.current.clear(); setFollow(!follow); if (!follow) announce('Following the route. I will call out turns and reported hazards.'); }}>
                  {follow ? 'Stop following' : 'Follow with GPS'}
                </Button></>}
              </div>
              {follow && <p className="muted small" role="status">{geo.error ?? gpsMessage}</p>}
              {!follow&&arrival&&<p role="status">{arrival}</p>}
            </>
          )}
        </Card>
      )}

      <Card>
        {practice?<h2 className="card-title">Practice hazard report</h2>:<><h2 className="card-title">Wheelchair surface sensing</h2>
        <p className="muted small">Mount the phone securely on the chair. The Curbcut surface model checks motion and uses location to draft up to 12 reports. Review them when stopped. Only confirmed reports stay on this phone. Leaving this screen clears drafts.</p>
        <Button kind={surfaceOn ? 'danger' : 'secondary'} icon={surfaceOn ? 'stop' : 'wave'} onClick={toggleSurface}>{surfaceOn ? 'Stop recording ride' : 'Record my ride'}</Button>
        {surfaceMsg && <p className="muted small" role="status">{surfaceMsg}</p>}
        {surfaceOn && motionDetail && <p className="muted small" aria-live="off">{motionDetail}</p>}</>}
        {suggestion && (
          <div className="suggest">
            <p>{pending.length} pending · Review one at a time</p>
            <p className="row-label">Possible {PIN_LABEL[suggestion.kind].toLowerCase()} · {suggestion.source === 'manual' ? 'Map selection' : 'Chair movement'}</p>
            <p className="small">{practice?"Practice":"Local"} report near {suggestion.at.lat.toFixed(4)}, {suggestion.at.lon.toFixed(4)}</p>
            <div className="button-row">
              <Button kind="primary" onClick={confirmReport}>Confirm report</Button>
              <Button kind="ghost" onClick={() => setSuggestion(null)}>Ignore</Button>
            </div>
          </div>
        )}
      </Card>

      <More title={`Hazard reports (${pins.length})`}>
        <Toggle label="Heatmap" hint="Shows where reports cluster (for NGOs and city teams)" checked={heat} onChange={setHeat} />
        {pins.length === 0 && <p className="muted">No reports yet. Choose “Hazard” above and tap the map, or record a ride.</p>}
        <ul className="list">
          {[...pins].sort((a, b) => confidence(b) - confidence(a)).slice(0, 30).map((pin) => (
            <li key={pin.id} className="list-row">
              <div>
                <p className="row-label"><span className="dot" style={{ background: PIN_COLOR[pin.kind] }} />{PIN_LABEL[pin.kind]} {isConfirmed(pin) ? <Pill kind="ok">confirmed</Pill> : <Pill>candidate</Pill>}</p>
                <p className="muted small">{pin.confirmations.length} confirmation{pin.confirmations.length === 1 ? '' : 's'} · confidence {Math.round(confidence(pin) * 100)}% · from {pin.source}</p>
              </div>
              <div className="row-actions">
                {!practice&&<button className="icon-btn" aria-label="Confirm" onClick={() => confirmPin(pin.id)}><Icon name="check" size={20} /></button>}
                <button className="icon-btn" aria-label="Delete" onClick={() => practice?setTemporary(rows=>rows.filter(x=>x.id!==pin.id)):removePin(pin.id)}><Icon name="trash" size={20} /></button>
              </div>
            </li>
          ))}
        </ul>
        {!practice&&<><div className="button-row">
          <Button icon="share" onClick={() => setExportText(exportPins())} disabled={!pins.length}>Preview export</Button>
          <Button icon="download" onClick={() => pinInput.current?.click()}>Import reports</Button>
        </div>
        <input ref={pinInput} type="file" accept="application/json,.json" hidden onChange={async (e) => {
          const f = e.target.files?.[0]; if (!f) return;
          const owner = ownResource('report-import', { exclusive: true });
          try {
            const data = await f.text();
            if (owner.active) announce(`Imported ${importPins(data)} new reports. File reports are unverified.`);
          } catch (err: any) { if (owner.active) announce(err.message); }
          finally { owner.release(); }
        }} />
        <p className="muted small">Reports expire after 30 days. Files contain type, approximate position rounded to four decimal places and UTC date. Repeated imports do not confirm a blockage.</p>
        {exportText && <>
          <textarea value={exportText} rows={5} readOnly aria-label="Report export preview" />
          <Button onClick={download}>Download local file</Button>
          <Button onClick={() => setExportText('')}>Cancel export</Button>
        </>}</>}
      </More>

      {!practice&&<More title="Map data">
        <p className="muted small">Current map: {mapName}. © OpenStreetMap contributors (ODbL). Import an OpenStreetMap .osm extract or an OpenSidewalks GeoJSON file for your area.</p>
        <div className="button-row">
          <Button onClick={() => fileInput.current?.click()}>Import map</Button>
          <Button onClick={runSelfTest} disabled={!graph}>Run 300-trip routing test</Button>
        </div>
        {selfTest && <p className="muted small" role="status">{selfTest}</p>}
        <input ref={fileInput} type="file" accept=".osm,.xml,.geojson,.json" hidden onChange={async (e) => {
          const f = e.target.files?.[0]; if (!f) return;
          const id=++mapLoad.current;
          try {
            const t = await f.text();
            if(id!==mapLoad.current)return;
            const data = t.trimStart().startsWith('{') ? parseGeoJson(t) : parseOsm(t);
            if (!data.ways.length) throw new Error('No paths found in that file.');
            setLoadError('');setOsm(data); setMapName(f.name); setStart(null); setEnd(null); setView(null);
          } catch (err: any) { if(id===mapLoad.current)setLoadError(err.message); }
        }} />
      </More>}

      <Note>Routes come from map tags and reports, which can be wrong or out of date. Check entrances and kerbs before relying on a route.</Note>
    </Screen>
  );
}
