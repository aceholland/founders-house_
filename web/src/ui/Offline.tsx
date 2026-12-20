import { useEffect, useState, useRef } from 'react';
import { asset } from '../core/models';
import { isNative } from '../core/speech';
import { Button, Card, More } from './kit';
import { readiness, type Inventory } from './readiness';

/*
 * Offline readiness. The app shell is cached on the first visit; this downloads every model,
 * runtime and media file into the same cache the service worker reads, so all tools work in
 * airplane mode afterwards (section 7: the demo tier must work offline).
 */

const CACHE = 'riri-assets';
const portable = typeof location !== 'undefined' && location.protocol === 'file:';

async function list(): Promise<Inventory | null> {
  try {
    const response = await fetch(asset('offline-assets.json'), { cache:'no-store' });
    if (response.ok) {
      const data: Inventory = await response.json();
      if (Array.isArray(data.files) && data.total > 0) {
        try { localStorage.setItem('riri.offline.list',JSON.stringify(data)); } catch { /* storage disabled */ }
        return data;
      }
    }
  } catch { /* offline */ }
  try {
    const saved = JSON.parse(localStorage.getItem('riri.offline.list') || 'null');
    return Array.isArray(saved?.files) && saved.total > 0 ? saved : null;
  } catch { return null; }
}

export function OfflineCard() {
  const [info, setInfo] = useState<Inventory | null>(null);
  const [installed, setInstalled] = useState(new Set<string>());
  const [progress, setProgress] = useState<number | null>(null);
  const [msg,setMsg] = useState('');
  const generation = useRef(0);
  const supported = isNative || (typeof caches !== 'undefined' && 'serviceWorker' in navigator);

  async function check(data:Inventory, download:boolean, key:number) {
    try {
      const cache = isNative ? null : await caches.open(CACHE);
      const present = new Set<string>();
      let count = 0;
      for (const file of data.files) {
        if (generation.current !== key) return;
        const url = asset(file.url);
        const offline = await cache?.match(url);
        if (offline?.ok && (await offline.blob()).size === file.bytes) present.add(file.url);
        else if (download || isNative) {
          const res = await fetch(url);
          if (res.ok && (await res.clone().blob()).size === file.bytes) {
            if (cache) await cache.put(url, res);
            present.add(file.url);
          }
        }
        count += file.bytes;
        if (download) setProgress(count/data.total);
      }
      if (generation.current === key) setInstalled(present);
    } catch {
      if (generation.current === key) setMsg('Could not verify every file. Check available storage or reopen Riri.');
    } finally {
      if (generation.current === key) setProgress(null);
    }
  }
  useEffect(() => {
    if (portable || !supported) return;
    const key = ++generation.current;
    void list().then(data => {
      if (generation.current !== key) return;
      if (!data) {setMsg('The list of offline files is unavailable. Try the sample visit.'); return;}
      setInfo(data);
      void check(data,false,key);
    });
    return () => { generation.current++; };
  }, [supported]);

  const status = info && readiness(info,installed);
  const download = () => {
    if (!info) return;
    setMsg(''); setProgress(0);
    void check(info,true,++generation.current);
  };
  return <Card>
    <h2 className="card-title">Offline use</h2>
    {portable ? <p>Browser demo. Try the clinic visit, example sound alerts and checkout without a connection. Use the Android app for the full model packs.</p>
      : !supported ? <p>Offline storage is unavailable here. Use the Android app for local models.</p>
      : info && status ? <>
        <p role="status">{status.ready ? 'All offline files checked' : installed.size + ' of ' + info.files.length + ' files checked'}</p>
        <More title="Check each tool">
          {status.features.map(f => <div key={f.title} className="row-between"><span>{f.title}</span><strong>{f.ready?'Ready':'Unverified'}</strong></div>)}
        </More>
        {!status.ready && !isNative && <Button icon="download" onClick={download} disabled={progress !== null}>
          {progress !== null ? Math.round(progress*100)+'% downloaded' : 'Download offline files ('+Math.ceil(info.total/1048576)+' MB)'}
        </Button>}
        <p className="muted small">Voice recognition depends on the speech service on your device.</p>
      </> : !msg && <p>Checking local files…</p>}
    {msg && <p role="status">{msg}</p>}
  </Card>;
}
