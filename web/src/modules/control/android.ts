import { Capacitor, registerPlugin } from '@capacitor/core';
import { useEffect, useRef, useState } from 'react';
import { onStopAll } from '../../core/feedback';
import { releaseResource } from '../../core/resources';
import { stopControl } from './engine';

interface Status { enabled: boolean; running: boolean; reason: string }
interface AndroidPointer {
  status(): Promise<Status>;
  settings(): Promise<void>;
  start(options: { threshold: number; holdMs: number; dwellMs: number }): Promise<Status>;
  stop(): Promise<Status>;
}
const pointer = registerPlugin<AndroidPointer>('RiriControl');

export function useAndroidPointer() {
  const available = Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable('RiriControl');
  const [state, setState] = useState<Status>({ enabled: false, running: false, reason: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dwell, setDwell] = useState(false);
  const generation = useRef(0);
  const live = useRef(false);

  async function run(call: () => Promise<Status>) {
    if (!available) return;
    const token = ++generation.current;
    setBusy(true);
    setError('');
    try {
      const result = await call();
      if (live.current && token === generation.current) setState(result);
    } catch (e) {
      if (live.current && token === generation.current) setError(e instanceof Error ? e.message : 'Check Android accessibility and camera permissions.');
    } finally {
      if (live.current && token === generation.current) setBusy(false);
    }
  }

  useEffect(() => {
    if (!available) return;
    live.current = true;
    const refresh = () => {
      if (document.hidden) return;
      const token = generation.current;
      void pointer.status().then(s => {
        if (live.current && generation.current === token) setState(s);
      }).catch(() => {
        if (live.current && token === generation.current) setError('Unable to check Android pointer status.');
      });
    };
    refresh();
    document.addEventListener('visibilitychange', refresh);
    const timer = window.setInterval(refresh, 2000);
    // Only this explicitly confirmed native session survives Home. Its visible
    // Android controls and notification can always end it away from the app.
    const remove = onStopAll(() => { if (!document.hidden) void run(() => pointer.stop()); });
    return () => {
      live.current = false;
      generation.current++;
      remove();
      document.removeEventListener('visibilitychange', refresh);
      window.clearInterval(timer);
      void pointer.stop().catch(() => {});
    };
  }, [available]);

  return {
    available, busy, error, state, dwell, setDwell,
    settings: () => run(async () => { await pointer.settings(); return pointer.status(); }),
    start: (threshold: number, holdMs: number, dwellMs: number) => {
      if (!available || document.hidden || busy || state.running || !state.enabled) return;
      stopControl();
      releaseResource('camera');
      void run(() => pointer.start({ threshold, holdMs, dwellMs: dwell ? dwellMs : 0 }));
    },
    stop: () => run(() => pointer.stop())
  };
}
