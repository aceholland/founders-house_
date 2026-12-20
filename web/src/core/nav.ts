import { useSyncExternalStore } from 'react';

/* Hash routing keeps the app working from any static host and from the offline cache. */

function read(): { path: string; params: URLSearchParams } {
  if (typeof location === 'undefined') return { path: '/', params: new URLSearchParams() };
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, query] = raw.split('?');
  return { path: path || '/', params: new URLSearchParams(query ?? '') };
}

let snapshot = read();
const listeners = new Set<() => void>();
if (typeof window !== 'undefined') window.addEventListener('hashchange', () => {
  snapshot = read();
  listeners.forEach((l) => l());
  window.scrollTo(0, 0);
  // Move focus to the new screen title so screen readers announce it.
  requestAnimationFrame(() => (document.getElementById('screen-title') ?? document.getElementById('home-title'))?.focus());
});

export function useRoute() {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => snapshot);
}

export function navigate(path: string) {
  if (location.hash === `#${path}`) return;
  location.hash = path;
}
