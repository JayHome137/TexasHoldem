import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import type { LocalTask, LocalResult } from './localDecision';

type Pending = {
  task: LocalTask;
  done: (value?: LocalResult) => void;
  worker?: Worker;
};
const idle: Worker[] = [];
const waiting: Pending[] = [];
const active = new Map<Worker, Pending>();

function retire(worker: Worker) {
  const pending = active.get(worker);
  active.delete(worker);
  const index = idle.indexOf(worker);
  if (index !== -1) idle.splice(index, 1);
  worker.removeAllListeners('message');
  void worker.terminate().catch(() => {});
  pending?.done();
}

function spawnWorker() {
  const dev = import.meta.url.endsWith('.ts');
  const worker = dev
    ? new Worker("require('tsx/cjs');require(" +
      JSON.stringify(fileURLToPath(new URL('./decisionWorker.ts', import.meta.url))) + ')', { eval: true, execArgv: [] })
    : new Worker(new URL('./decision-worker.mjs', import.meta.url), { execArgv: [] });
  worker.on('error', () => retire(worker));
  worker.on('exit', () => {
    if (active.has(worker) || idle.includes(worker)) retire(worker);
  });
  worker.on('message', (value: LocalResult | null) => {
    const job = active.get(worker);
    if (!job) return;
    active.delete(worker);
    idle.push(worker);
    worker.unref();
    job.done(value ?? undefined);
  });
  return worker;
}

function dispatch() {
  while (waiting.length && (idle.length || active.size < 2)) {
    const current = waiting.shift()!;
    try {
      const worker = current.worker = idle.pop() ?? spawnWorker();
      active.set(worker, current);
      worker.ref();
      worker.postMessage(current.task);
    } catch {
      if (current.worker) retire(current.worker);
      else current.done();
    }
  }
}

// Bounded queue, including time spent waiting. Expired solves cannot block
// the next table. Runtime failures degrade to the caller's legal fallback.
export function runWorker(task: LocalTask, deadline: number, signal?: AbortSignal): Promise<LocalResult | undefined> {
  const remaining = deadline - performance.now();
  if (signal?.aborted || remaining <= 0 || waiting.length >= 16) return Promise.resolve(undefined);
  return new Promise(resolve => {
    let settled = false;
    const cancel = () => {
      if (job.worker) retire(job.worker);
      else job.done();
    };
    const timer = setTimeout(cancel, remaining);
    const job: Pending = { task, done(value) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      const i = waiting.indexOf(job);
      if (i !== -1) waiting.splice(i, 1);
      resolve(value);
      dispatch();
    } };
    signal?.addEventListener('abort', cancel, { once: true });
    waiting.push(job);
    dispatch();
  });
}
