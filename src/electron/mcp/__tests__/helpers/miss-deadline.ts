import type { ConnectorPauseStore } from "../../connector-pause";

/** Loses the next request of this kind, so it gets no answer before its deadline. */
export function missDeadline(store: ConnectorPauseStore, op: string) {
  const journal = store as Any;
  const sync = journal.sync.bind(store);
  journal.sync = (request: { op: string }, ...rest: unknown[]) => {
    if (request.op !== op) return sync(request, ...rest);
    journal.sync = sync;
    journal.worker.postMessage = () => undefined;
    return sync(request, 1);
  };
}
