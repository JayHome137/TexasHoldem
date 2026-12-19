import { parentPort } from 'node:worker_threads';
import { runLocal, type LocalTask } from './localDecision';

parentPort?.on('message', (task: LocalTask) => {
  try {
    parentPort!.postMessage(runLocal(task));
  } catch {
    parentPort!.postMessage(null);
  }
});
