import { useEffect, useState } from 'react';
import { asset } from '../core/models';
import { countDownload } from '../core/cacheFile';
import { isNative } from '../core/speech';
import { Button, Card } from './kit';

/*
 * Offline readiness. The app shell is cached on the first visit; this downloads every model,
 * runtime and media file into the same cache the service worker reads, so all tools work in
 * airplane mode afterwards (section 7: the demo tier must work offline).
 */

const CACHE = 'guide-assets-v2';
const LIST = 'guide.offline.list.v2';
interface Item { url: string; bytes: number }

async function list(): Promise<{ total: number; files: Item[] } | null> {
  try {
    if (!navigator.onLine) throw new Error('Offline');
    const r = await fetch(asset('offline-assets.json'), { cache: 'no-store' });
    if (r.ok) { const d = await r.json(); localStorage.setItem(LIST, JSON.stringify(d)); return d; }
  } catch { /* offline: use the copy from the last visit */ }
  try { return JSON.parse(localStorage.getItem(LIST) ?? 'null'); } catch { return null; }
}

export function OfflineCard() {
  const [info, setInfo] = useState<{ total: number; files: Item[] } | null>(null);
  const [cached, setCached] = useState(0);
  const [progress, setProgress] = useState<number | null>(null);
  const [msg, setMsg] = useState('');
  const supported = typeof caches !== 'undefined' && 'serviceWorker' in navigator;

  const check = async (data = info) => {
    if (!data || !supported) return;
    const c = await caches.open(CACHE);
    let n = 0;
    for (const f of data.files) if (await c.match(asset(f.url))) n += f.bytes;
    setCached(n);
  };

  useEffect(() => { list().then((d) => { setInfo(d); void check(d).catch(() => setMsg('Allow site storage to save offline files.')); }); }, []); // eslint-disable-line

  const download = async () => {
    if (!info) return;
    setMsg('');
    setProgress(0);
    try { await (navigator as any).storage?.persist?.(); } catch { /* optional */ }
    try {
      const c = await caches.open(CACHE);
      let done = 0;
      for (const f of info.files) {
        const url = asset(f.url);
        if (!(await c.match(url))) {
          try {
            const r = await fetch(url);
            const counted = countDownload(r, f.bytes, bytes => {
              setProgress(Math.floor(1000 * (done + bytes) / info.total) / 1000);
            });
            await c.put(url, counted);
          } catch {
            setMsg('Download interrupted. Check your connection or storage, then tap Download to resume.');
            break;
          }
        }
        done += f.bytes;
        setProgress(done / info.total);
      }
      await check();
    } catch { setMsg('Storage unavailable. Free some space or allow site storage and retry.'); }
    finally { setProgress(null); }
  };

  if (isNative) {
    return (
      <Card>
        <h2 className="card-title">Offline use</h2>
        <p className="row-label">Ready for airplane mode · every model is built into this app</p>
      </Card>
    );
  }
  if (!supported) return null;
  const mb = (b: number) => `${(b / 1048576).toFixed(0)} MB`;
  const ready = info && cached === info.total;

  return (
    <Card>
      <h2 className="card-title">Offline use</h2>
      {!info ? (
        <p className="muted small" role="status">Connect to load the offline file list. If it stays unavailable, refresh this page.</p>
      ) : ready ? (
        <p className="row-label">Ready for airplane mode · {mb(info.total)} saved on this device</p>
      ) : (
        <>
          <p className="muted small">Save models and media ({mb(info.total)}) for offline use. Keep this page open. {cached > 0 && `${mb(cached)} already saved.`}</p>
          {progress !== null && <p className="small">{mb(progress * info.total)} of {mb(info.total)} · {progress >= 0.999 ? 'Checking files…' : 'Downloading'}</p>}
          {progress !== null && <div className="meter" role="progressbar" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${progress * 100}%` }} /></div>}
          <Button kind="primary" icon="download" onClick={download} disabled={progress !== null}>{progress !== null ? `Downloading… ${Math.round(progress * 100)}%` : 'Download for offline use'}</Button>
        </>
      )}
      {msg && <p className="error small" role="alert">{msg}</p>}
    </Card>
  );
}
