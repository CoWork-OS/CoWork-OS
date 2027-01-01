import type { ConnectorPauseStore } from "../../connector-pause";

/** Gives every request time on a busy machine, so only `missDeadline` makes one miss its deadline. */
export function allowSlowDisk(store: ConnectorPauseStore) {
  const journal = store as Any;
  const sync = journal.sync.bind(store);
  journal.sync = (request: unknown, timeout = 5_000) => sync(request, timeout);
}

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
