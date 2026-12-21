import { useEffect, useMemo, useRef, useState } from 'react';
import { announce, onStopAll } from '../../core/feedback';
import { asset } from '../../core/models';
import { AIDS, aidFor, updateProfile, useProfile } from '../../core/profile';
import { getPositionOnce, requestMotionPermission, useGeolocation } from '../../core/sensors';
import { ownResource, ResourceOwner } from '../../core/resources';
import { Icon } from '../../ui/Icon';
import { Big, Button, Card, More, Note, Pill, Screen, Segmented, Toggle } from '../../ui/kit';
import { distanceToRoute, haversine, LatLon } from './geo';
import { astar, buildGraph, nearestNode, OsmData, parseGeoJson, parseOsm, reachable, Route, routeSteps, unverified } from './graph';
import { addPin, confidence, confirmPin, exportPins, importPins, isConfirmed, PIN_LABEL, PinKind, removePin, usePins } from './pins';
import { SurfaceSensor } from './surfaceSensor';
import { setActiveRoute, steerCue } from './steer';
import { useHeading } from '../../core/heading';
import { navigate } from '../../core/nav';
import { useVoiceActions } from '../../core/voice';
import { similarity } from '../kiosk/kiosk';
import { clearDestination, readDestination } from './destination';

type TapMode = 'start' | 'end' | 'pin';

const PIN_COLOR: Record<PinKind, string> = {
  kerb: '#d92d20', step: '#d92d20', blocked: '#7a1d14', bump: '#e08a00', rough: '#c7a100', steep: '#9b51e0', obstacle: '#2563eb'
};

export function RoutesScreen() {
  const p = useProfile();
  const aid = aidFor(p);
  const pins = usePins();
  const [osm, setOsm] = useState<OsmData | null>(null);
  const [mapName, setMapName] = useState('Cubbon Park, Bengaluru');
  const [loadError, setLoadError] = useState('');
  const [start, setStart] = useState<string | null>(null);
  const [end, setEnd] = useState<string | null>(null);
  const [desired, setDesired] = useState(readDestination);
  const [tap, setTap] = useState<TapMode>('start');
  const [pinKind, setPinKind] = useState<PinKind>('kerb');
  const [heat, setHeat] = useState(false);
  const [follow, setFollow] = useState(false);
  const [view, setView] = useState<{ cx: number; cy: number; scale: number } | null>(null);
  const [surfaceOn, setSurfaceOn] = useState(false);
  const [surfaceMsg, setSurfaceMsg] = useState('');
  const [suggestion, setSuggestion] = useState<{ kind: PinKind; at: LatLon; source: 'manual' | 'wheelchair' } | null>(null);
  const [exportText, setExportText] = useState('');
  const [selfTest, setSelfTest] = useState('');
  const sensor = useRef<ResourceOwner | null>(null);
  const geo = useGeolocation(follow || surfaceOn);
  const heading = useHeading(follow, geo.fix?.heading ?? null, geo.fix?.speed ?? null);
  const lastCue = useRef('');
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ x: number; y: number; cx: number; cy: number; moved: boolean } | null>(null);
  const spokenStep = useRef(-1);
  const spokenPins = useRef(new Set<string>());
  const fileInput = useRef<HTMLInputElement>(null);
  const pinInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetch(asset('maps/cubbon_park.osm')).then((r) => r.text()).then((t) => setOsm(parseOsm(t))).catch((e) => setLoadError(String(e)));
  }, []);
  useEffect(() => onStopAll(() => {
    setFollow(false); sensor.current?.release(); setSurfaceOn(false);
    setSuggestion(null); setExportText(''); setSurfaceMsg(''); setActiveRoute(null); setDesired('');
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
  const summary = route
    ? `${Math.round(route.length)} metres, about ${Math.max(1, Math.round(route.length / speed / 60))} minutes. ${steps.length} directions.${unknown ? ' Check ' + unknown + ' before travelling. Some measurements are missing.' : ''}`
    : start && end ? `No route found for ${aid.title.toLowerCase()} between these points.` : '';

  const readRoute = () => {
    if (!route) return;
    const parts = steps.map((s) => `${s.text}, ${Math.round(s.metres)} metres${s.pins.length ? `. Caution: ${s.pins.map((x) => PIN_LABEL[x.kind].toLowerCase()).join(', ')} reported` : ''}`);
    announce(`${summary} ${parts.join('. ')}.`);
  };

  // GPS follow: announce upcoming steps and hazards (Soundscape-style callouts).
  useEffect(() => {
    if (!follow || !geo.fix || !graph || !route || geo.error || geo.fix.accuracy > 40 || Date.now() - geo.fix.at > 15_000) return;
    const here = { lat: geo.fix.lat, lon: geo.fix.lon };
    const off = distanceToRoute(here, route.nodes.map(id => graph.nodes.get(id)!));
    if (off > 40) { announce('You seem to be off the route. Stop and check, or choose a new start.'); return; }
    steps.forEach((s, i) => {
      const d = haversine(here, graph.nodes.get(s.at)!);
      if (d < 15 && i > spokenStep.current) { spokenStep.current = i; announce(`${s.text}. ${Math.round(s.metres)} metres.`); }
    });
    for (const pin of pins) {
      const d = haversine(here, pin);
      if (d < 25 && !spokenPins.current.has(pin.id)) { spokenPins.current.add(pin.id); announce(`${PIN_LABEL[pin.kind]} reported nearby, about ${Math.max(5, Math.round(d / 5) * 5)} metres.`); return; }
    }
    const h = heading();
    if (h !== null) {
      const cue = steerCue(here, h, route.nodes.map((id) => graph.nodes.get(id)!));
      if (cue && cue.word !== lastCue.current) { lastCue.current = cue.word; if (cue.word !== 'on course') announce(cue.word); }
    }
    const goal = graph.nodes.get(route.nodes[route.nodes.length - 1])!;
    if (haversine(here, goal) < 12) { announce('You have arrived.'); setFollow(false); }
  }, [geo.fix]); // eslint-disable-line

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
    const owner = ownResource('route-start', { exclusive: true });
    const fix = await getPositionOnce();
    if (!owner.active) return;
    owner.release();
    if (!fix || !graph) { announce('Your location is not available.'); return; }
    const id = nearestNode(graph, fix, 120);
    if (!id) { announce('You are not inside this map area.'); return; }
    setStart(id); setTap('end');
    announce('Start set to your location.');
  };

  const toggleSurface = async () => {
    if (sensor.current?.active) { sensor.current.release(); setSurfaceMsg(''); return; }
    const owner = ownResource('ride', { exclusive: true });
    sensor.current = owner;
    owner.cleanup(() => setSurfaceOn(false));
    const granted = await requestMotionPermission();
    if (!owner.active) return;
    if (!granted) { owner.release(); setSurfaceMsg('Motion access declined. Add a report on the map.'); return; }
    const s = new SurfaceSensor((r) => {
      if (!owner.active) return;
      setSurfaceMsg(`Smooth ${Math.round(r.probabilities[0] * 100)}% · rough ${Math.round(r.probabilities[1] * 100)}% · bump ${Math.round(r.probabilities[2] * 100)}%`);
      if (r.kind) {
        const kind: PinKind = r.kind === 'bump' ? 'bump' : 'rough';
        const fix = currentFix.current;
        if (!fix || fix.accuracy > 30 || Date.now() - fix.at > 15_000) {
          setSurfaceMsg('Possible bump or rough surface. Location uncertain. Mark the map manually.');
          return;
        }
        setSuggestion(prev => prev ?? { kind, at: fix, source: 'wheelchair' });
        announce(`The chair motion suggests a possible ${r.kind === 'bump' ? 'bump' : 'rough surface'}. Report it?`);
      }
    });
    setSurfaceMsg('Starting motion sensors…');
    owner.cleanup(() => s.stop());
    setSurfaceOn(true);
    const err = await s.start();
    if (!owner.active) return;
    if (err) { owner.release(); setSurfaceMsg(err); return; }
    setSurfaceMsg('Recording. Keep the phone on the chair, not in your hand.');
  };

  const currentFix = useRef(geo.fix);
  currentFix.current = geo.fix;
  const download = () => {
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
    if (!route || !graph) return;
    const pts = route.nodes.map((id) => ({ lat: graph.nodes.get(id)!.lat, lon: graph.nodes.get(id)!.lon }));
    setActiveRoute({ name: `${places.find((x) => x.id === start)?.name ?? 'start'} to ${places.find((x) => x.id === end)?.name ?? 'destination'}`, points: pts });
    navigate('/guide');
  };
  const findPlace = (q: string) => {
    const scored = places.map((pl) => ({ pl, s: similarity(q, pl.name) })).sort((a, b) => b.s - a.s);
    return scored[0] && scored[0].s >= 0.6 ? scored[0].pl : null;
  };
  useVoiceActions('Routes', [
    { say: ['route to', 'take me to', 'go to', 'navigate to'], run: (rest) => {
      const pl = findPlace(rest);
      if (!pl) { announce(`I could not find ${rest}. Places are: ${places.map((x) => x.name).join(', ')}.`); return; }
      setEnd(pl.id); announce(`Destination: ${pl.name}.`);
      if (!start) void useMyLocation();
    } },
    { say: ['from', 'start from'], run: (rest) => { const pl = findPlace(rest); if (pl) { setStart(pl.id); announce(`Start: ${pl.name}.`); } } },
    { say: ['read route', 'directions', 'read directions'], run: readRoute },
    { say: ['follow', 'start walking', 'follow route'], run: () => { if (route) { spokenStep.current = -1; spokenPins.current.clear(); setFollow(true); announce('Following the route.'); } } },
    { say: ['walk with guide', 'guide me'], run: () => { if (route) walkWithGuide(); } },
    { say: ['list places', 'where can i go', 'places'], run: () => announce(`Places: ${places.map((x) => x.name).join(', ')}.`) },
    { say: ['wheelchair'], run: () => updateProfile({ aid: 'manual' }) },
    { say: ['walking'], run: () => updateProfile({ aid: 'foot' }) },
    { say: ['record ride', 'record my ride'], run: () => void toggleSurface() }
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
        <Button icon="route" onClick={() => navigate('/trip?stage=route')}>Try the sample clinic map</Button>
        {desired && graph && <Note kind="warn">No unique match for “{desired}” on this map. Choose a destination or import another map.</Note>}
        <div className="field">
          <label htmlFor="aid-r">Route for</label>
          <select id="aid-r" value={p.aid} onChange={(e) => updateProfile({ aid: e.target.value })}>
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
        <Button kind="ghost" icon="target" onClick={useMyLocation}>Start from my location</Button>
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
            <Button disabled={!start} onClick={() => { if (start && graph) setSuggestion({ kind: pinKind, at: graph.nodes.get(start)!, source: 'manual' }); }}>Mark selected start</Button>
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
                <Button kind="primary" icon="eye" onClick={walkWithGuide}>Walk with Riri</Button>
                <Button kind={follow ? 'danger' : 'secondary'} icon="route" onClick={() => { spokenStep.current = -1; spokenPins.current.clear(); setFollow(!follow); if (!follow) announce('Following the route. I will call out turns and reported hazards.'); }}>
                  {follow ? 'Stop following' : 'Follow with GPS'}
                </Button>
              </div>
              {follow && <p className="muted small">{geo.error ?? (geo.fix ? `GPS accurate to ${Math.round(geo.fix.accuracy)} m` : 'Waiting for GPS…')}</p>}
            </>
          )}
        </Card>
      )}

      <Card>
        <h2 className="card-title">Wheelchair surface sensing</h2>
        <p className="muted small">Phone motion (accelerometer + gyroscope) runs through the Curbcut surface model to spot bumps and rough patches. Nothing is uploaded; only a hazard you confirm is saved.</p>
        <Button kind={surfaceOn ? 'danger' : 'secondary'} icon={surfaceOn ? 'stop' : 'wave'} onClick={toggleSurface}>{surfaceOn ? 'Stop recording ride' : 'Record my ride'}</Button>
        {surfaceMsg && <p className="muted small" role="status">{surfaceMsg}</p>}
        {suggestion && (
          <div className="suggest">
            <p className="row-label">Possible {PIN_LABEL[suggestion.kind].toLowerCase()} · {suggestion.source === 'manual' ? 'Map selection' : 'Chair movement'}</p>
            <p className="small">Local report near {suggestion.at.lat.toFixed(4)}, {suggestion.at.lon.toFixed(4)}</p>
            <div className="button-row">
              <Button kind="primary" onClick={() => { addPin(suggestion.kind, suggestion.at, suggestion.source); setSuggestion(null); announce('Saved on this device.'); }}>Confirm report</Button>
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
                <button className="icon-btn" aria-label="Confirm" onClick={() => confirmPin(pin.id)}><Icon name="check" size={20} /></button>
                <button className="icon-btn" aria-label="Delete" onClick={() => removePin(pin.id)}><Icon name="trash" size={20} /></button>
              </div>
            </li>
          ))}
        </ul>
        <div className="button-row">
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
        </>}
      </More>

      <More title="Map data">
        <p className="muted small">Current map: {mapName}. © OpenStreetMap contributors (ODbL). Import an OpenStreetMap .osm extract or an OpenSidewalks GeoJSON file for your area.</p>
        <div className="button-row">
          <Button onClick={() => fileInput.current?.click()}>Import map</Button>
          <Button onClick={runSelfTest} disabled={!graph}>Run 300-trip routing test</Button>
        </div>
        {selfTest && <p className="muted small" role="status">{selfTest}</p>}
        <input ref={fileInput} type="file" accept=".osm,.xml,.geojson,.json" hidden onChange={async (e) => {
          const f = e.target.files?.[0]; if (!f) return;
          try {
            const t = await f.text();
            const data = t.trimStart().startsWith('{') ? parseGeoJson(t) : parseOsm(t);
            if (!data.ways.length) throw new Error('No paths found in that file.');
            setOsm(data); setMapName(f.name); setStart(null); setEnd(null); setView(null);
          } catch (err: any) { setLoadError(err.message); }
        }} />
      </More>

      <Note>Routes come from map tags and reports, which can be wrong or out of date. Check entrances and kerbs before relying on a route.</Note>
    </Screen>
  );
}
