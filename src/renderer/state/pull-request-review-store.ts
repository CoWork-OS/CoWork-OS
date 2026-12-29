import { useSyncExternalStore } from "react";
import type {
  PullRequestFiles,
  PullRequestPage,
  PullRequestTarget,
} from "../../shared/pull-request-review";
import { ipcErrorMessage } from "../utils/ipc-error-message";

/** What one pull request showed last, for as long as the window is open. */
export interface PullRequestSnapshot {
  page?: PullRequestPage;
  files?: PullRequestFiles;
  loading: boolean;
  loadingFiles: boolean;
  /** Why the last reading failed. What was read before stays on screen. */
  problem?: string;
  filesProblem?: string;
  /** A newer commit than the one shown is on GitHub. */
  newer: boolean;
}

const EMPTY: PullRequestSnapshot = { loading: false, loadingFiles: false, newer: false };
/** An answer younger than this is shown again without asking. */
const FRESH_MS = 30_000;
const MAX_KEPT = 10;

const snapshots = new Map<string, PullRequestSnapshot>();
const requests = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();
const keyOf = (target: PullRequestTarget) => target.url.toLowerCase();

function publish(key: string, change: Partial<PullRequestSnapshot>): void {
  const next = { ...(snapshots.get(key) ?? EMPTY), ...change };
  snapshots.delete(key);
  snapshots.set(key, next);
  for (const oldest of snapshots.keys()) {
    if (snapshots.size <= MAX_KEPT) break;
    snapshots.delete(oldest);
  }
  for (const listener of listeners) listener();
}

/**
 * Reads a pull request, then its files unless this commit's are here already. With `follow` false
 * a newer commit is only announced: the page doesn't change under somebody who reads it.
 */
export function loadPullRequest(
  target: PullRequestTarget,
  { follow = true, force = true }: { follow?: boolean; force?: boolean } = {},
): Promise<void> {
  const key = keyOf(target);
  const shown = snapshots.get(key);
  if (!force && shown?.page && shown.files && Date.now() - shown.page.status.fetchedAt < FRESH_MS)
    return Promise.resolve();
  const running = requests.get(key);
  // Whoever asks after a change of their own needs an answer from after it.
  if (running) return force && follow ? running.then(() => loadPullRequest(target)) : running;
  const request = read(target, key, follow).finally(() => requests.delete(key));
  requests.set(key, request);
  return request;
}

async function read(target: PullRequestTarget, key: string, follow: boolean): Promise<void> {
  publish(key, { loading: true });
  let page: PullRequestPage;
  try {
    const result = await window.electronAPI.readPullRequest(target);
    if (!result.ok) return publish(key, { loading: false, problem: result.message });
    page = result.page;
  } catch (error) {
    return publish(key, { loading: false, problem: ipcErrorMessage(error) });
  }
  const before = snapshots.get(key) ?? EMPTY;
  if (!follow && before.page && before.page.headSha !== page.headSha)
    return publish(key, { loading: false, newer: true });
  const known = before.files?.headSha === page.headSha;
  publish(key, {
    page,
    loading: false,
    problem: undefined,
    newer: false,
    ...(known ? {} : { files: undefined, filesProblem: undefined, loadingFiles: true }),
  });
  if (known) return;
  try {
    const result = await window.electronAPI.readPullRequestFiles(target, page.headSha);
    publish(
      key,
      result.ok
        ? {
            files: result.files,
            loadingFiles: false,
            ...(result.page ? { page: result.page } : {}),
          }
        : { loadingFiles: false, filesProblem: result.message },
    );
  } catch (error) {
    publish(key, { loadingFiles: false, filesProblem: ipcErrorMessage(error) });
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePullRequest(target: PullRequestTarget): PullRequestSnapshot {
  return useSyncExternalStore(subscribe, () => snapshots.get(keyOf(target)) ?? EMPTY);
}
