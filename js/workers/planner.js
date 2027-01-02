// Coaching Planner worker: runs optimisations off the page's main thread.
// Messages in: { id, P, timeLimitMs }. Out: { id, type: 'progress', nodes, ms } and { id, type: 'done', result }.
import { optimise } from '../data/planner/optimiser.js';

self.onmessage = (e) => {
  const { id, P, timeLimitMs } = e.data || {};
  const result = optimise(P, { timeLimitMs, onProgress: (p) => self.postMessage({ id, type: 'progress', nodes: p.nodes, ms: p.ms }) });
  self.postMessage({ id, type: 'done', result });
};
