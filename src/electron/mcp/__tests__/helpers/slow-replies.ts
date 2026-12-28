import type { ConnectorPauseStore } from "../../connector-pause";

/**
 * Gives the journal 10 seconds to answer instead of 500 ms. For tests about what the journal
 * records, not about its deadline: a busy machine can miss 500 ms and fail them at random.
 */
export function allowSlowReplies(store: ConnectorPauseStore): ConnectorPauseStore {
  const journal = store as Any;
  const sync = journal.sync.bind(store);
  journal.sync = (request: unknown) => sync(request, 10_000);
  return store;
}
