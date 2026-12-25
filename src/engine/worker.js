// Layout worker. 'generate' runs a whole brief; its independent recipes are handed to sub-workers (this same file), which answer 'job' messages.
import { generate, runJob } from './index.js';
import { makePool } from './pool.js';

const spawn = () => {
  const w = new Worker(self.location.href, { type: 'module' });
  return {
    run: (job) => new Promise((resolve, reject) => {
      w.onmessage = ({ data }) => data.type === 'done' ? resolve(data.result) : reject(new Error(data.message));
      w.onerror = (e) => { e.preventDefault?.(); reject(new Error(e.message || 'sub-worker failed')); };
      w.postMessage({ type: 'job', job });
    }),
    close: () => w.terminate(),
  };
};

self.onmessage = async ({ data }) => {
  if (data?.type === 'job') {
    try { self.postMessage({ type: 'done', result: runJob(data.job) }); }
    catch (error) { self.postMessage({ type: 'failed', message: error?.message || String(error) }); }
    return;
  }
  if (data?.type !== 'generate') return;
  // leave one core for the page; more than 8 sub-workers gains little (the slowest recipe sets the time) and costs memory
  const size = Math.min(8, (self.navigator?.hardwareConcurrency || 2) - 1);
  const pool = typeof Worker !== 'undefined' && size > 1 ? makePool(size, spawn, runJob) : null;
  try {
    const result = await generate(data.brief, {
      onProgress: (progress) => self.postMessage({ type: 'progress', progress }),
      runJobs: pool?.run,
    });
    self.postMessage({ type: 'result', result });
  } catch (error) {
    self.postMessage({ type: 'error', message: error?.message || String(error) });
  } finally {
    pool?.close();
  }
};
