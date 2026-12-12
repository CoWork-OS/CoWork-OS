import { Worker } from "worker_threads";
import { isDirectJsonRun } from "../utils/direct-run-stdio";

/** Workers have independent consoles. Their default stdout would interleave
 * migration diagnostics with JSON records even when the parent redirects logs. */
export function startDatabaseThread(entry: string, workerData: unknown): Worker {
  if (!isDirectJsonRun(process.argv)) return new Worker(entry, { workerData });
  const worker = new Worker(entry, { workerData, stdout: true });
  worker.stdout.pipe(process.stderr, { end: false });
  return worker;
}
