import { useSyncExternalStore } from 'react';

export interface TaskChoice { id: string; label: string }
export type TaskResult = {
  kind: 'opened' | 'prepared' | 'skipped' | 'cancelled' | 'unavailable' | 'expired';
  summary: string;
};
export interface TaskToken { id: number; revision: number; owner: string }
export interface Task extends TaskToken {
  goal: string;
  steps: readonly string[];
  step: number;
  status: 'idle' | 'running' | 'choosing' | 'paused' | 'ended';
  choices: readonly TaskChoice[];
  activeChoice: string | null;
  allowOrdinal: boolean;
  expiresAt: number;
  result: TaskResult | null;
}

export type TaskEvent = TaskToken & (
  | { type: 'choices'; options: readonly TaskChoice[] }
  | { type: 'select'; index: number }
  | { type: 'pause' | 'resume' | 'skip' | 'cancel' | 'expire' }
  | { type: 'finish'; result: TaskResult }
);

const lifetime = 60_000;
export function createTask(id: number, owner: string, goal: string, steps: readonly string[], now = Date.now()): Task {
  return { id, owner, goal, steps: [...steps], step: 0, status: 'running', revision: 0,
    choices: [], activeChoice: null, allowOrdinal: true, expiresAt: now + lifetime, result: null };
}

/** Immutable, in-memory local choices only. A selection never authorizes a transaction. */
export function reduceTask(t: Task, event: TaskEvent, now = Date.now()): Task {
  if (event.id !== t.id || event.owner !== t.owner || event.revision !== t.revision ||
      t.status === 'ended' || t.status === 'idle') return t;
  const next = { ...t, revision: t.revision + 1, activeChoice: null, expiresAt: now + lifetime };
  const finish = (result: TaskResult): Task => ({ ...next, status: 'ended', choices: [], expiresAt: 0, result });
  if (event.type === 'cancel') return { ...finish({ kind: 'cancelled', summary: 'Cancelled.' }), goal: '', steps: [] };
  if (now >= t.expiresAt) return finish({ kind: 'expired', summary: 'The choice expired. Ask again.' });
  if (event.type === 'expire') return t;
  if (event.type === 'pause') return { ...next, status: 'paused', choices: [] };
  if (event.type === 'resume') return t.status === 'paused' ? { ...next, status: 'running' } : t;
  if (t.status === 'paused') return t;
  switch (event.type) {
    case 'skip': return t.step + 1 < t.steps.length
      ? { ...next, status: 'running', choices: [], step: t.step + 1 }
      : finish({ kind: 'skipped', summary: 'Skipped.' });
    case 'choices': {
      if (!event.options.length || new Set(event.options.map(o => o.id)).size !== event.options.length) return t;
      // If the list changes, a spoken ordinal could refer to an earlier version.
      const changed = t.choices.length > 0 && (event.options.length !== t.choices.length ||
        t.choices.some((o, i) => o.id !== event.options[i].id || o.label !== event.options[i].label));
      return { ...next, status: 'choosing', choices: event.options.map(o => ({ ...o })), allowOrdinal: t.allowOrdinal && !changed };
    }
    case 'select': {
      const option = t.choices[event.index];
      if (t.status !== 'choosing' || !option) return t;
      return { ...next, status: 'running', choices: [], activeChoice: option.id };
    }
    case 'finish': return finish(event.result);
  }
}

let state: Task = { ...createTask(0, '', '', [], 0), status: 'idle', expiresAt: 0 };
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
export function getTask() { return state; }
export function useTask() {
  return useSyncExternalStore(fn => { listeners.add(fn); return () => listeners.delete(fn); }, getTask);
}
function commit(next: Task) {
  if (next === state) return state;
  state = next;
  clearTimeout(timer);
  if (next.expiresAt > 0) {
    const token = taskToken(next);
    timer = setTimeout(() => dispatchTask({ ...token, type: 'expire' }), Math.max(0, next.expiresAt - Date.now()));
  }
  listeners.forEach(fn => fn());
  return state;
}
export function taskToken({ id, revision, owner }: Task = state): TaskToken { return { id, revision, owner }; }
export function startTask(owner: string, goal: string, steps: string[] = [goal]) {
  return commit(createTask(state.id + 1, owner, goal, steps));
}
export function dispatchTask(event: TaskEvent) { return commit(reduceTask(state, event)); }
export function cancelTask() { return dispatchTask({ ...taskToken(), type: 'cancel' }); }
export function pauseTask() { return dispatchTask({ ...taskToken(), type: 'pause' }); }
