// Runs independent engine jobs on several workers. `spawn()` returns { run(job) -> Promise, close() } (browser Worker or Node worker thread).
// Results come back in job order, so the output is the same as running the jobs one after another. A job whose worker dies is run on this thread.
export function makePool(size, spawn, runLocal) {
  const lanes = [];
  return {
    async run(jobs, onDone) {
      const out = new Array(jobs.length);
      let next = 0;
      // zoned concepts take much longer than a row recipe: start them first so they do not end up last on one core
      const order = jobs.map((_, i) => i).sort((a, b) => (jobs[b].heavy || 0) - (jobs[a].heavy || 0) || a - b);
      await Promise.all(Array.from({ length: Math.min(size, jobs.length) }, async (_, li) => {
        while (next < order.length) {
          const i = order[next++];
          try { lanes[li] ||= spawn(); out[i] = await lanes[li].run(jobs[i]); }
          catch (e) { console.warn('Layout sub-worker failed; running this job here', e?.message || e); lanes[li]?.close(); lanes[li] = null; out[i] = runLocal(jobs[i]); }
          onDone?.(jobs[i]);
        }
      }));
      return out;
    },
    close() { for (const l of lanes) l?.close(); lanes.length = 0; },
  };
}
