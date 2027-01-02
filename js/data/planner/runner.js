// Coaching Planner: run optimisations in a worker (or, where workers aren't
// available, on the page after a short pause), one at a time, cancellable.

import { optimise } from './optimiser.js';

let worker = null, seq = 0;
const pending = new Map();
function getWorker() {
  if (worker !== null) return worker;
  try {
    worker = new Worker(new URL('../../workers/planner.js', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      const m = e.data, p = pending.get(m.id);
      if (!p) return;
      if (m.type === 'progress') p.onProgress?.(m);
      else { pending.delete(m.id); p.resolve(m.result); }
    };
    worker.onerror = () => { for (const p of pending.values()) p.reject(new Error('The optimiser stopped unexpectedly.')); pending.clear(); worker = false; };
  } catch { worker = false; }
  return worker;
}

/** Stop everything running (the worker is restarted on the next run). */
export function cancelAll() {
  if (worker) { worker.terminate(); worker = null; }
  for (const p of pending.values()) p.resolve({ status: 'cancelled', alloc: null });
  pending.clear();
}

/** Optimise P. → Promise<result>; result.status 'cancelled' when cancelAll() was called. */
export function runOptimise(P, { timeLimitMs = 8000, onProgress } = {}) {
  const w = getWorker();
  if (w) {
    const id = ++seq;
    return new Promise((resolve, reject) => { pending.set(id, { resolve, reject, onProgress }); w.postMessage({ id, P, timeLimitMs }); });
  }
  return new Promise((resolve) => setTimeout(() => resolve(optimise(P, { timeLimitMs, onProgress })), 30));
}
