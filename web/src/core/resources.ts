import { useSyncExternalStore } from 'react';

/**
 * Claim before asking for permission. Attach cleanup as each asset arrives, even
 * if Stop may already have happened, then check .active before using the asset.
 * release() is idempotent and safe to use directly as a React effect cleanup.
 */
export interface ResourceOwner {
  readonly active: boolean;
  cleanup(dispose: () => void): void;
  release(): void;
}

interface Entry {
  name: string;
  crossRoute: boolean;
  owner: ResourceOwner;
}

const live = new Set<Entry>();
const observers = new Set<() => void>();
let snapshot: readonly string[] = [];
let closing = false;
function publish() {
  const names = [...new Set(Array.from(live, e => e.name))].sort();
  if (names.length === snapshot.length && names.every((name, i) => name === snapshot[i])) return;
  snapshot = names;
  observers.forEach(fn => fn());
}
function dispose(fn: () => void) {
  try { fn(); } catch { /* One platform failure must never block the remaining releases. */ }
}

export function currentResources(): readonly string[] { return snapshot; }
export function useResources() {
  return useSyncExternalStore(fn => { observers.add(fn); return () => observers.delete(fn); }, currentResources);
}

export function releaseResource(name: string) {
  for (const entry of [...live]) if (entry.name === name) entry.owner.release();
}

export function ownResource(name: string, options: { crossRoute?: boolean; exclusive?: boolean } = {}): ResourceOwner {
  const disposers: Array<() => void> = [];
  const entry: Entry = {
    name, crossRoute: !!options.crossRoute,
    owner: {
      get active() { return live.has(entry); },
      cleanup(fn) { if (live.has(entry)) disposers.push(fn); else dispose(fn); },
      release() {
        if (!live.delete(entry)) return;
        // Release platform assets before any UI notifications registered first.
        for (const fn of disposers.splice(0).reverse()) dispose(fn);
        publish();
      }
    }
  };
  if (closing || (typeof document !== 'undefined' && document.hidden)) return entry.owner;
  if (options.exclusive) releaseResource(name);
  if (name === 'camera') releaseResource('pointer');
  if (name === 'pointer') releaseResource('camera');
  live.add(entry);
  publish();
  return entry.owner;
}

/** Navigation leaves only explicitly app-wide inputs. Full stop releases even those. */
export function releaseResources(scope: 'route' | 'all' = 'all') {
  if (closing) return;
  closing = true;
  try {
    for (const { owner, crossRoute } of [...live]) if (scope === 'all' || !crossRoute) owner.release();
  } finally { closing = false; }
}
